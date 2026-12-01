import { invoke } from "@tauri-apps/api/core";
import { KNOWN_IPC_ERROR_CODE_LIST } from "./types";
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
  BookSettingsSummaryDto,
  BookStatusDto,
  BudgetLineDto,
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
  ContributionEntryDto,
  ContributionLimitDto,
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
  EducationFundingDto,
  EducationOverviewDto,
  EducationProfileDto,
  EmploymentDto,
  ExpectedInflowUpdateDto,
  ExportRegisterCsvDto,
  ExportRegisterCsvReq,
  ExportableRegistersDto,
  HostedBackupResultDto,
  IdentityDocumentDto,
  IncomeLineDto,
  InvestmentsViewDto,
  IpcErrorCode,
  IpcErrorPayload,
  KnownIpcErrorCode,
  LoanRowDto,
  LoansViewDto,
  LoyaltyActivityDto,
  LoyaltyProgramDto,
  LoyaltyTransferResultDto,
  McpInfoDto,
  MinorUnitsString,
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
  SavedCredentialsStatusDto,
  PassphraseValidationDto,
  PayrollSplitDto,
  PersonDetailDto,
  PersonDto,
  PinnedLinkDto,
  PolicyBeneficiaryDto,
  PolicyCoverageDto,
  PolicyRowDto,
  PolicyVehicleFilterDto,
  PropertiesViewDto,
  PropertyFilterDto,
  PropertyRowDto,
  QuoteDto,
  ReceivableDetailDto,
  RecordLoyaltyActivityReq,
  RegisterFilterDto,
  RetirementEducationDetailDto,
  RetirementEducationViewDto,
  RevealSecretDto,
  SaveBalanceReq,
  SaveBalanceResponseDto,
  SaveLoyaltyBalanceReq,
  SavePolicyCashValueReq,
  SavePolicyCashValueResponseDto,
  SavePropertyValueReq,
  SavePropertyValueResponseDto,
  SaveVehicleValueReq,
  SaveVehicleValueResponseDto,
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
} from "./types";

export const KNOWN_IPC_ERROR_CODES: ReadonlySet<KnownIpcErrorCode> =
  new Set<KnownIpcErrorCode>(KNOWN_IPC_ERROR_CODE_LIST);

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isKnownIpcErrorCode(value: string): value is KnownIpcErrorCode {
  return KNOWN_IPC_ERROR_CODES.has(value as KnownIpcErrorCode);
}

function extractIpcPayload(value: unknown): IpcErrorPayload | null {
  if (!isPlainRecord(value)) {
    return null;
  }
  if (typeof value.code === "string") {
    const trimmedCode = value.code.trim();
    if (!trimmedCode) {
      return null;
    }
    const details = isPlainRecord(value.details) ? value.details : undefined;
    return { code: trimmedCode, details };
  }
  if ("error" in value && isPlainRecord(value.error)) {
    return extractIpcPayload(value.error);
  }
  return null;
}

function parseIpcErrorString(raw: string): IpcClientError | null {
  const trimmed = raw.trim();
  if (!trimmed) {
    return null;
  }
  if (trimmed.startsWith("{")) {
    try {
      const parsed: unknown = JSON.parse(trimmed);
      const payload = extractIpcPayload(parsed);
      if (payload) {
        return new IpcClientError(payload.code, payload.details);
      }
    } catch {
      // Fall through to raw code check.
    }
  }
  if (isKnownIpcErrorCode(trimmed)) {
    return new IpcClientError(trimmed);
  }
  return null;
}

export class IpcClientError extends Error {
  readonly code: IpcErrorCode;
  readonly details?: Record<string, unknown>;

  constructor(code: IpcErrorCode, details?: Record<string, unknown>) {
    super(code);
    this.name = "IpcClientError";
    this.code = code;
    this.details = details;
  }
}

export class StaleSessionError extends Error {
  constructor() {
    super("stale_session");
    this.name = "StaleSessionError";
  }
}

export function isStaleSessionError(err: unknown): err is StaleSessionError {
  return err instanceof StaleSessionError;
}

export function isIpcClientError(err: unknown): err is IpcClientError {
  return err instanceof IpcClientError;
}

export function hasIpcErrorCode(err: unknown, code: IpcErrorCode): boolean {
  return normalizeIpcError(err).code === code;
}

export function isLockedIpcError(err: unknown): boolean {
  return normalizeIpcError(err).code === "locked";
}

export function isDisconnectedIpcError(err: unknown): boolean {
  return normalizeIpcError(err).code === "disconnected";
}

export function isConflictIpcError(err: unknown): boolean {
  return normalizeIpcError(err).code === "conflict";
}

export type IpcCommandName =
  | "get_device_settings"
  | "save_device_settings"
  | "validate_passphrase"
  | "create_book"
  | "open_book"
  | "saved_credentials_status"
  | "unlock_saved_book"
  | "connect_saved_hosted"
  | "forget_saved_credential"
  | "pick_book_directory"
  | "lock_book"
  | "book_status"
  | "list_people"
  | "create_person"
  | "list_accounts"
  | "create_account"
  | "needs_review"
  | "get_nav_counts"
  | "parse_money_input"
  | "save_balance"
  | "undo_last"
  | "search_book"
  | "reveal_secret"
  | "copy_secret_to_clipboard"
  | "open_login_url"
  | "list_currencies"
  | "upsert_currency"
  | "list_quotes"
  | "add_quote"
  | "delete_quote"
  | "list_investments"
  | "set_receivable_detail"
  | "set_expected_inflow_detail"
  | "list_account_subtypes"
  | "add_account_subtype"
  | "list_retirement_and_education"
  | "set_retirement_education_detail"
  | "set_account_beneficiaries"
  | "list_benefits_records"
  | "create_benefits_record"
  | "update_benefits_record"
  | "delete_benefits_record"
  | "list_loans"
  | "set_loan_detail"
  | "list_properties"
  | "create_property"
  | "update_property"
  | "save_property_value"
  | "net_worth_overview"
  | "snapshot_now"
  | "delete_snapshot"
  | "revise_snapshot"
  | "set_include_entities"
  | "list_policies"
  | "create_policy"
  | "update_policy"
  | "delete_policy"
  | "set_policy_coverages"
  | "set_policy_beneficiaries"
  | "save_policy_cash_value"
  | "list_vehicles"
  | "create_vehicle"
  | "update_vehicle"
  | "delete_vehicle"
  | "add_vehicle_odometer"
  | "save_vehicle_value"
  | "set_vehicle_warranties"
  | "list_cards"
  | "set_card_extras"
  | "set_card_prior_products"
  | "set_card_authorized_users"
  | "set_card_reward_rules"
  | "list_cash_accounts"
  | "set_cash_account_extras"
  | "get_budget_view"
  | "set_stated_annual_after_tax_income"
  | "create_budget_line"
  | "update_budget_line"
  | "delete_budget_line"
  | "copy_budget_line_from_source"
  | "create_employment"
  | "update_employment"
  | "delete_employment"
  | "set_payroll_splits"
  | "create_income_line"
  | "update_income_line"
  | "delete_income_line"
  | "list_services"
  | "create_service"
  | "update_service"
  | "delete_service"
  | "get_contributions_overview"
  | "seed_starter_contribution_limits"
  | "acknowledge_contribution_starter_notice"
  | "upsert_contribution_limit"
  | "delete_contribution_limit"
  | "add_contribution_entry"
  | "update_contribution_entry"
  | "delete_contribution_entry"
  | "list_tax_years"
  | "get_tax_year"
  | "create_tax_year"
  | "delete_tax_year"
  | "add_tax_installment"
  | "update_tax_installment"
  | "delete_tax_installment"
  | "add_tax_payment"
  | "update_tax_payment"
  | "delete_tax_payment"
  | "list_pinned_links"
  | "create_pinned_link"
  | "update_pinned_link"
  | "delete_pinned_link"
  | "list_loyalty_programs"
  | "create_loyalty_program"
  | "update_loyalty_program"
  | "delete_loyalty_program"
  | "save_loyalty_balance"
  | "record_loyalty_activity"
  | "transfer_loyalty_points"
  | "list_loyalty_activities"
  | "list_identity_documents"
  | "create_identity_document"
  | "update_identity_document"
  | "delete_identity_document"
  | "list_credit_scores"
  | "list_latest_credit_scores"
  | "add_credit_score"
  | "update_credit_score"
  | "delete_credit_score"
  | "get_agenda"
  | "get_agenda_settings"
  | "update_agenda_settings"
  | "sync_agenda_notifications"
  | "list_custom_column_defs"
  | "create_custom_column_def"
  | "update_custom_column_def"
  | "delete_custom_column_def"
  | "list_custom_column_values"
  | "set_custom_column_value"
  | "list_attachments_meta"
  | "add_attachment"
  | "read_attachment_bytes"
  | "delete_attachment"
  | "get_about_info"
  | "get_mcp_info"
  | "get_license_text"
  | "backup_book"
  | "list_exportable_registers"
  | "export_register_csv"
  | "connect_hosted"
  | "unlock_from_keychain"
  | "clear_mobile_keychain_token"
  | "hosted_request_backup"
  | "list_balance_observations"
  | "update_account_notes"
  | "update_account"
  | "set_account_secret_note"
  | "close_account"
  | "reopen_account"
  | "delete_account"
  | "get_person"
  | "update_person"
  | "archive_person"
  | "unarchive_person"
  | "delete_person"
  | "list_signup_bonuses"
  | "get_signup_bonus"
  | "create_signup_bonus"
  | "update_signup_bonus"
  | "delete_signup_bonus"
  | "upsert_signup_bonus_requirement"
  | "update_signup_bonus_requirement_progress"
  | "delete_signup_bonus_requirement"
  | "get_education_overview"
  | "list_education_profiles"
  | "create_education_profile"
  | "update_education_profile"
  | "delete_education_profile"
  | "list_education_courses"
  | "create_education_course"
  | "update_education_course"
  | "delete_education_course"
  | "list_education_funding"
  | "create_education_funding"
  | "update_education_funding"
  | "delete_education_funding"
  | "update_book_settings"
  | "list_audit_log"
  | "book_health_check";

export function normalizeIpcError(err: unknown): IpcClientError {
  if (err instanceof IpcClientError) {
    return err;
  }
  const directPayload = extractIpcPayload(err);
  if (directPayload) {
    return new IpcClientError(directPayload.code, directPayload.details);
  }
  if (typeof err === "string") {
    return parseIpcErrorString(err) ?? new IpcClientError("internal", { message: err });
  }
  if (err instanceof Error) {
    const fromMessage = parseIpcErrorString(err.message);
    if (fromMessage) {
      return fromMessage;
    }
    return new IpcClientError("internal", { message: err.message });
  }
  if (isPlainRecord(err) && typeof err.message === "string") {
    const fromMessage = parseIpcErrorString(err.message);
    if (fromMessage) {
      return fromMessage;
    }
    return new IpcClientError("internal", { message: err.message });
  }
  return new IpcClientError("internal");
}

export interface IpcTransport {
  invoke<T>(command: string, args?: Record<string, unknown>): Promise<T>;
}

export const tauriTransport: IpcTransport = {
  async invoke<T>(command: string, args?: Record<string, unknown>): Promise<T> {
    try {
      return await invoke<T>(command, args);
    } catch (err) {
      throw normalizeIpcError(err);
    }
  },
};

type BalanceRetryBaseline = Pick<AccountRowDto, "balance_minor" | "closed_on" | "currency" | "currency_scale">;

export interface CaiShenClient {
  getDeviceSettings(): Promise<DeviceSettingsDto>;
  saveDeviceSettings(settings: DeviceSettingsDto): Promise<void>;
  validatePassphrase(first: string, second: string): Promise<PassphraseValidationDto>;
  createBook(req: CreateBookReq): Promise<BookStatusDto>;
  openBook(req: OpenBookReq): Promise<BookStatusDto>;
  savedCredentialsStatus(paths: string[], hostUrls: string[]): Promise<SavedCredentialsStatusDto>;
  unlockSavedBook(path: string): Promise<BookStatusDto>;
  connectSavedHosted(req: ConnectSavedHostedReq): Promise<BookStatusDto>;
  forgetSavedCredential(kind: "local" | "hosted", target: string): Promise<void>;
  pickBookDirectory(
    mode: DirectoryPickerMode,
    currentPath?: string | null,
  ): Promise<string | null>;
  lockBook(): Promise<void>;
  bookStatus(): Promise<BookStatusDto>;
  listPeople(): Promise<PersonDto[]>;
  createPerson(req: CreatePersonReq): Promise<PersonDto>;
  listAccounts(filter: RegisterFilterDto): Promise<AccountsViewDto>;
  createAccount(req: CreateAccountReq): Promise<AccountRowDto>;
  needsReview(): Promise<NeedsReviewDto>;
  getNavCounts(): Promise<NavCountsDto>;
  parseMoneyInput(input: string, currencyCode: string): Promise<MinorUnitsString>;
  saveBalance(req: SaveBalanceReq, retryIfUnchangedFrom?: BalanceRetryBaseline): Promise<SaveBalanceResponseDto>;
  undoLast(): Promise<UndoResponseDto>;
  searchBook(query: string): Promise<SearchHitDto[]>;
  revealSecret(req: SecretFieldReq): Promise<RevealSecretDto>;
  copySecretToClipboard(req: SecretFieldReq): Promise<CopySecretDto>;
  openLoginUrl(url: string): Promise<void>;
  listCurrencies(): Promise<CurrencyDto[]>;
  upsertCurrency(req: UpsertCurrencyReq): Promise<CurrencyDto>;
  listQuotes(): Promise<QuoteDto[]>;
  addQuote(req: AddQuoteReq): Promise<QuoteDto>;
  deleteQuote(quoteId: number): Promise<void>;
  listInvestments(filter?: RegisterFilterDto): Promise<InvestmentsViewDto>;
  setReceivableDetail(req: SetReceivableDetailReq): Promise<ReceivableDetailDto>;
  setExpectedInflowDetail(req: SetExpectedInflowDetailReq): Promise<ExpectedInflowUpdateDto>;
  listAccountSubtypes(accountKind?: "retirement" | "education"): Promise<AccountSubtypeDto[]>;
  addAccountSubtype(req: AddAccountSubtypeReq): Promise<AccountSubtypeDto>;
  listRetirementAndEducation(filter?: RegisterFilterDto): Promise<RetirementEducationViewDto>;
  setRetirementEducationDetail(
    req: SetRetirementEducationDetailReq,
  ): Promise<RetirementEducationDetailDto>;
  setAccountBeneficiaries(req: SetAccountBeneficiariesReq): Promise<BeneficiaryDto[]>;
  listBenefitsRecords(personId?: number): Promise<BenefitsRecordDto[]>;
  createBenefitsRecord(req: CreateBenefitsRecordReq): Promise<BenefitsRecordDto>;
  updateBenefitsRecord(req: UpdateBenefitsRecordReq): Promise<BenefitsRecordDto>;
  deleteBenefitsRecord(id: number): Promise<void>;
  listLoans(filter?: RegisterFilterDto): Promise<LoansViewDto>;
  setLoanDetail(req: SetLoanDetailReq): Promise<LoanRowDto>;
  listProperties(filter?: PropertyFilterDto): Promise<PropertiesViewDto>;
  createProperty(req: CreatePropertyReq): Promise<PropertyRowDto>;
  updateProperty(req: UpdatePropertyReq): Promise<PropertyRowDto>;
  savePropertyValue(req: SavePropertyValueReq): Promise<SavePropertyValueResponseDto>;
  netWorthOverview(filter?: NetWorthFilterDto): Promise<NetWorthOverviewDto>;
  snapshotNow(): Promise<SnapshotDto>;
  deleteSnapshot(snapshotId: number): Promise<void>;
  reviseSnapshot(asOf: string): Promise<SnapshotDto>;
  setIncludeEntities(include: boolean): Promise<boolean>;
  listPolicies(filter?: PolicyVehicleFilterDto): Promise<PolicyRowDto[]>;
  createPolicy(req: CreatePolicyReq): Promise<PolicyRowDto>;
  updatePolicy(req: UpdatePolicyReq): Promise<PolicyRowDto>;
  deletePolicy(policyId: number): Promise<void>;
  setPolicyCoverages(req: SetPolicyCoveragesReq): Promise<PolicyCoverageDto[]>;
  setPolicyBeneficiaries(req: SetPolicyBeneficiariesReq): Promise<PolicyBeneficiaryDto[]>;
  savePolicyCashValue(req: SavePolicyCashValueReq): Promise<SavePolicyCashValueResponseDto>;
  listVehicles(filter?: PolicyVehicleFilterDto): Promise<VehicleRowDto[]>;
  createVehicle(req: CreateVehicleReq): Promise<VehicleRowDto>;
  updateVehicle(req: UpdateVehicleReq): Promise<VehicleRowDto>;
  deleteVehicle(vehicleId: number): Promise<void>;
  addVehicleOdometer(req: AddVehicleOdometerReq): Promise<VehicleOdometerDto>;
  saveVehicleValue(req: SaveVehicleValueReq): Promise<SaveVehicleValueResponseDto>;
  setVehicleWarranties(req: SetVehicleWarrantiesReq): Promise<VehicleWarrantyDto[]>;
  listCards(filter?: RegisterFilterDto): Promise<CardsViewDto>;
  setCardExtras(req: SetCardExtrasReq): Promise<CardRowDto>;
  setCardPriorProducts(req: SetCardPriorProductsReq): Promise<CardPriorProductDto[]>;
  setCardAuthorizedUsers(req: SetCardAuthorizedUsersReq): Promise<CardAuthorizedUserDto[]>;
  setCardRewardRules(req: SetCardRewardRulesReq): Promise<CardRewardRuleDto[]>;
  listCashAccounts(filter?: RegisterFilterDto): Promise<CashAccountsViewDto>;
  setCashAccountExtras(req: SetCashAccountExtrasReq): Promise<CashAccountRowDto>;
  getBudgetView(year: number, month: number): Promise<BudgetViewDto>;
  setStatedAnnualAfterTaxIncome(req: SetStatedAnnualIncomeReq): Promise<StatedAnnualIncomeDto>;
  createBudgetLine(req: CreateBudgetLineReq): Promise<BudgetLineDto>;
  updateBudgetLine(req: UpdateBudgetLineReq): Promise<BudgetLineDto>;
  deleteBudgetLine(id: number): Promise<void>;
  copyBudgetLineFromSource(req: CopyBudgetLineSourceReq): Promise<BudgetLineDto>;
  createEmployment(req: CreateEmploymentReq): Promise<EmploymentDto>;
  updateEmployment(req: UpdateEmploymentReq): Promise<EmploymentDto>;
  deleteEmployment(id: number): Promise<void>;
  setPayrollSplits(req: SetPayrollSplitsReq): Promise<PayrollSplitDto[]>;
  createIncomeLine(req: CreateIncomeLineReq): Promise<IncomeLineDto>;
  updateIncomeLine(req: UpdateIncomeLineReq): Promise<IncomeLineDto>;
  deleteIncomeLine(id: number): Promise<void>;
  listServices(): Promise<ServiceDto[]>;
  createService(req: CreateServiceReq): Promise<ServiceDto>;
  updateService(req: UpdateServiceReq): Promise<ServiceDto>;
  deleteService(id: number): Promise<void>;
  getContributionsOverview(taxYear: number): Promise<ContributionsOverviewDto>;
  seedStarterContributionLimits(taxYear: number): Promise<SeedStarterLimitsDto>;
  acknowledgeContributionStarterNotice(taxYear: number): Promise<void>;
  upsertContributionLimit(req: UpsertContributionLimitReq): Promise<ContributionLimitDto>;
  deleteContributionLimit(id: number): Promise<void>;
  addContributionEntry(req: AddContributionEntryReq): Promise<ContributionEntryDto>;
  updateContributionEntry(req: UpdateContributionEntryReq): Promise<ContributionEntryDto>;
  deleteContributionEntry(id: number): Promise<void>;
  listTaxYears(): Promise<TaxYearDto[]>;
  getTaxYear(id: number): Promise<TaxYearDto>;
  createTaxYear(req: CreateTaxYearReq): Promise<TaxYearDto>;
  deleteTaxYear(id: number): Promise<void>;
  addTaxInstallment(req: AddTaxInstallmentReq): Promise<TaxInstallmentDto>;
  updateTaxInstallment(req: UpdateTaxInstallmentReq): Promise<TaxInstallmentDto>;
  deleteTaxInstallment(id: number): Promise<void>;
  addTaxPayment(req: AddTaxPaymentReq): Promise<TaxPaymentDto>;
  updateTaxPayment(req: UpdateTaxPaymentReq): Promise<TaxPaymentDto>;
  deleteTaxPayment(id: number): Promise<void>;
  listPinnedLinks(taxYearId?: number | null): Promise<PinnedLinkDto[]>;
  createPinnedLink(req: CreatePinnedLinkReq): Promise<PinnedLinkDto>;
  updatePinnedLink(req: UpdatePinnedLinkReq): Promise<PinnedLinkDto>;
  deletePinnedLink(id: number): Promise<void>;
  listLoyaltyPrograms(): Promise<LoyaltyProgramDto[]>;
  createLoyaltyProgram(req: CreateLoyaltyProgramReq): Promise<LoyaltyProgramDto>;
  updateLoyaltyProgram(req: UpdateLoyaltyProgramReq): Promise<LoyaltyProgramDto>;
  deleteLoyaltyProgram(id: number): Promise<void>;
  saveLoyaltyBalance(req: SaveLoyaltyBalanceReq): Promise<LoyaltyProgramDto>;
  recordLoyaltyActivity(req: RecordLoyaltyActivityReq): Promise<LoyaltyProgramDto>;
  transferLoyaltyPoints(req: TransferLoyaltyPointsReq): Promise<LoyaltyTransferResultDto>;
  listLoyaltyActivities(programId?: number | null): Promise<LoyaltyActivityDto[]>;
  listIdentityDocuments(personId?: number | null): Promise<IdentityDocumentDto[]>;
  createIdentityDocument(req: CreateIdentityDocumentReq): Promise<IdentityDocumentDto>;
  updateIdentityDocument(req: UpdateIdentityDocumentReq): Promise<IdentityDocumentDto>;
  deleteIdentityDocument(id: number): Promise<void>;
  listCreditScores(personId?: number | null): Promise<CreditScoreDto[]>;
  listLatestCreditScores(personId?: number | null): Promise<CreditScoreDto[]>;
  addCreditScore(req: AddCreditScoreReq): Promise<CreditScoreDto>;
  updateCreditScore(req: UpdateCreditScoreReq): Promise<CreditScoreDto>;
  deleteCreditScore(id: number): Promise<void>;
  getAgenda(asOf?: string | null, personId?: number | null): Promise<AgendaViewDto>;
  getAgendaSettings(): Promise<AgendaSettingsDto>;
  updateAgendaSettings(req: UpdateAgendaSettingsReq): Promise<AgendaSettingsDto>;
  syncAgendaNotifications(
    asOf?: string | null,
    labels?: Record<string, string> | null,
  ): Promise<NotificationSyncDto>;
  listCustomColumnDefs(register?: string | null): Promise<CustomColumnDefDto[]>;
  createCustomColumnDef(req: CreateCustomColumnDefReq): Promise<CustomColumnDefDto>;
  updateCustomColumnDef(req: UpdateCustomColumnDefReq): Promise<CustomColumnDefDto>;
  deleteCustomColumnDef(id: number): Promise<void>;
  listCustomColumnValues(
    register: string,
    recordId?: number | null,
  ): Promise<CustomColumnValueDto[]>;
  setCustomColumnValue(req: SetCustomColumnValueReq): Promise<CustomColumnValueDto | null>;
  listAttachmentsMeta(
    recordTable?: string | null,
    recordId?: number | null,
  ): Promise<AttachmentMetaDto[]>;
  addAttachment(req: AddAttachmentReq): Promise<AttachmentMetaDto>;
  readAttachmentBytes(attachmentId: number): Promise<AttachmentPayloadDto>;
  deleteAttachment(attachmentId: number): Promise<void>;
  getAboutInfo(): Promise<AboutInfoDto>;
  getMcpInfo(): Promise<McpInfoDto>;
  getLicenseText(): Promise<string>;
  backupBook(destPath: string): Promise<BackupResultDto>;
  listExportableRegisters(): Promise<ExportableRegistersDto>;
  exportRegisterCsv(req: ExportRegisterCsvReq): Promise<ExportRegisterCsvDto>;
  connectHosted(req: ConnectHostedReq): Promise<BookStatusDto>;
  unlockFromKeychain(): Promise<BookStatusDto>;
  clearMobileKeychainToken(): Promise<void>;
  hostedRequestBackup(): Promise<HostedBackupResultDto>;
  listBalanceObservations(
    accountId: number,
    limit?: number | null,
  ): Promise<BalanceObservationDto[]>;
  updateAccountNotes(
    accountId: number,
    notes: string | null,
    expectedVersion: number,
  ): Promise<AccountRowDto>;
  updateAccount(accountId: number, patch: UpdateAccountPatch): Promise<AccountRowDto>;
  setAccountSecretNote(
    accountId: number,
    secretNote: string | null,
    expectedVersion: number,
  ): Promise<AccountRowDto>;
  closeAccount(
    accountId: number,
    closedOn: string,
    expectedVersion: number,
  ): Promise<AccountRowDto>;
  reopenAccount(accountId: number, expectedVersion: number): Promise<AccountRowDto>;
  deleteAccount(accountId: number, expectedVersion: number): Promise<void>;
  getPerson(personId: number): Promise<PersonDetailDto>;
  updatePerson(personId: number, patch: UpdatePersonPatch): Promise<PersonDetailDto>;
  archivePerson(personId: number): Promise<PersonDetailDto>;
  unarchivePerson(personId: number): Promise<PersonDetailDto>;
  deletePerson(personId: number): Promise<void>;
  listSignupBonuses(
    accountId?: number | null,
    status?: string | null,
  ): Promise<SignupBonusViewDto[]>;
  getSignupBonus(bonusId: number): Promise<SignupBonusViewDto>;
  createSignupBonus(input: NewSignupBonusInput): Promise<SignupBonusViewDto>;
  updateSignupBonus(bonusId: number, patch: UpdateSignupBonusPatch): Promise<SignupBonusViewDto>;
  deleteSignupBonus(bonusId: number): Promise<void>;
  upsertSignupBonusRequirement(
    bonusId: number,
    input: UpsertSignupBonusRequirementInput,
  ): Promise<SignupBonusViewDto>;
  updateSignupBonusRequirementProgress(
    requirementId: number,
    progress: {
      current_amount_minor?: MinorUnitsString | null;
      current_count?: number | null;
      completed?: boolean | null;
    },
  ): Promise<SignupBonusViewDto>;
  deleteSignupBonusRequirement(requirementId: number): Promise<SignupBonusViewDto>;
  getEducationOverview(personId?: number | null): Promise<EducationOverviewDto>;
  listEducationProfiles(personId?: number | null): Promise<EducationProfileDto[]>;
  createEducationProfile(input: NewEducationProfileInput): Promise<EducationProfileDto>;
  updateEducationProfile(
    profileId: number,
    patch: UpdateEducationProfilePatch,
  ): Promise<EducationProfileDto>;
  deleteEducationProfile(profileId: number): Promise<void>;
  listEducationCourses(
    personId?: number | null,
    profileId?: number | null,
    status?: string | null,
  ): Promise<EducationCourseDto[]>;
  createEducationCourse(input: NewEducationCourseInput): Promise<EducationCourseDto>;
  updateEducationCourse(
    courseId: number,
    patch: UpdateEducationCoursePatch,
  ): Promise<EducationCourseDto>;
  deleteEducationCourse(courseId: number): Promise<void>;
  listEducationFunding(
    personId?: number | null,
    kind?: string | null,
  ): Promise<EducationFundingDto[]>;
  createEducationFunding(input: NewEducationFundingInput): Promise<EducationFundingDto>;
  updateEducationFunding(
    fundingId: number,
    patch: UpdateEducationFundingPatch,
  ): Promise<EducationFundingDto>;
  deleteEducationFunding(fundingId: number): Promise<void>;
  updateBookSettings(patch: UpdateBookSettingsPatch): Promise<BookSettingsSummaryDto>;
  listAuditLog(filter?: AuditLogFilterDto | null): Promise<AuditLogEntryDto[]>;
  bookHealthCheck(): Promise<BookHealthReportDto>;
}

export function createClient(transport: IpcTransport = tauriTransport): CaiShenClient {
  let sessionGeneration = 0;
  let lastBudgetViewPeriod: { year: number; month: number } | null = null;
  let lastContributionsTaxYear: number | null = null;
  let lastReportingCurrency: string | null = null;
  let lastAgendaSettings: AgendaSettingsDto | null = null;
  const MAX_CONFLICT_RETRIES = 3;

  function recordBookStatusCurrency(status: BookStatusDto | null | undefined): void {
    const code = status?.reporting_currency?.trim().toUpperCase();
    if (code) {
      lastReportingCurrency = code;
    }
  }

  async function call<T>(command: IpcCommandName, args?: Record<string, unknown>): Promise<T> {
    switch (command) {
      case "create_book":
      case "open_book":
      case "unlock_saved_book":
      case "lock_book":
      case "connect_hosted":
      case "connect_saved_hosted":
      case "unlock_from_keychain":
        sessionGeneration += 1;
        lastBudgetViewPeriod = null;
        lastContributionsTaxYear = null;
        lastReportingCurrency = null;
        lastAgendaSettings = null;
        break;
    }
    try {
      const result = await transport.invoke<T>(command, args);
      if (
        command === "book_status" ||
        command === "create_book" ||
        command === "open_book" ||
        command === "unlock_saved_book" ||
        command === "connect_hosted" ||
        command === "connect_saved_hosted" ||
        command === "unlock_from_keychain"
      ) {
        recordBookStatusCurrency(result as unknown as BookStatusDto);
      } else if (command === "update_book_settings") {
        const summary = result as unknown as BookSettingsSummaryDto;
        const code = summary?.reporting_currency?.trim().toUpperCase();
        if (code) {
          lastReportingCurrency = code;
        }
      } else if (command === "get_agenda_settings" || command === "update_agenda_settings") {
        lastAgendaSettings = result as unknown as AgendaSettingsDto;
      }
      return result;
    } catch (err) {
      throw normalizeIpcError(err);
    }
  }

  async function verifyReportingCurrencyUnchanged(expectedCurrency: string | null): Promise<boolean> {
    if (!expectedCurrency) {
      return false;
    }
    try {
      const status = await call<BookStatusDto>("book_status");
      const current = status?.reporting_currency?.trim().toUpperCase() ?? null;
      return current !== null && current === expectedCurrency;
    } catch {
      return false;
    }
  }

  function currentBudgetPeriod(): { year: number; month: number } {
    if (lastBudgetViewPeriod) {
      return lastBudgetViewPeriod;
    }
    const now = new Date();
    return { year: now.getUTCFullYear(), month: now.getUTCMonth() + 1 };
  }

  async function retryVersionedOnConflict<T>(
    initialVersion: number | null | undefined,
    fetchLatestVersion: () => Promise<number | null>,
    run: (expectedVersion: number) => Promise<T>,
    runWithoutRetry: () => Promise<T>,
  ): Promise<T> {
    const generation = sessionGeneration;
    if (typeof initialVersion !== "number") {
      const result = await runWithoutRetry();
      if (generation !== sessionGeneration) {
        throw new StaleSessionError();
      }
      return result;
    }
    let version = initialVersion;
    for (let attempt = 0; attempt <= MAX_CONFLICT_RETRIES; attempt += 1) {
      try {
        const result = await run(version);
        if (generation !== sessionGeneration) {
          throw new StaleSessionError();
        }
        return result;
      } catch (err) {
        if (generation !== sessionGeneration) {
          throw new StaleSessionError();
        }
        if (attempt >= MAX_CONFLICT_RETRIES || !isConflictIpcError(err)) {
          throw err;
        }
        let latestVersion: number | null;
        try {
          latestVersion = await fetchLatestVersion();
        } catch (fetchErr) {
          if (generation !== sessionGeneration) {
            throw new StaleSessionError();
          }
          throw fetchErr;
        }
        if (generation !== sessionGeneration) {
          throw new StaleSessionError();
        }
        if (latestVersion === null || latestVersion <= version) {
          throw err;
        }
        version = latestVersion;
      }
    }
    throw new IpcClientError("conflict");
  }

  async function fetchLatestAccountVersion(accountId: number): Promise<number | null> {
    const view = await call<AccountsViewDto>("list_accounts", {
      filter: { include_closed: true, include_entities: true },
    });
    return view.rows.find((row) => row.id === accountId)?.version ?? null;
  }

  async function fetchLatestPropertyVersion(propertyId: number): Promise<number | null> {
    const view = await call<PropertiesViewDto>("list_properties", {
      filter: { include_closed: true, include_entities: true },
    });
    return view.rows.find((r) => r.id === propertyId)?.version ?? null;
  }

  async function fetchLatestRecordVersionForRegister(
    register: string,
    recordId: number,
  ): Promise<number | null> {
    switch (register) {
      case "account":
        return fetchLatestAccountVersion(recordId);
      case "property":
        return fetchLatestPropertyVersion(recordId);
      case "policy": {
        const rows = await call<PolicyRowDto[]>("list_policies", {
          filter: { include_entities: true },
        });
        return rows.find((r) => r.id === recordId)?.version ?? null;
      }
      case "vehicle": {
        const rows = await call<VehicleRowDto[]>("list_vehicles", {
          filter: { include_entities: true },
        });
        return rows.find((r) => r.id === recordId)?.version ?? null;
      }
      case "loyalty_program": {
        const rows = await call<LoyaltyProgramDto[]>("list_loyalty_programs");
        return rows.find((r) => r.id === recordId)?.version ?? null;
      }
      case "identity_document": {
        const rows = await call<IdentityDocumentDto[]>("list_identity_documents", {
          person_id: null,
        });
        return rows.find((r) => r.id === recordId)?.version ?? null;
      }
      case "tax_year": {
        const years = await call<TaxYearDto[]>("list_tax_years");
        return years.find((r) => r.id === recordId)?.version ?? null;
      }
      case "service": {
        const rows = await call<ServiceDto[]>("list_services");
        return rows.find((r) => r.id === recordId)?.version ?? null;
      }
      case "benefits_record": {
        const rows = await call<BenefitsRecordDto[]>("list_benefits_records", {
          account_id: null,
          person_id: null,
        });
        return rows.find((r) => r.id === recordId)?.version ?? null;
      }
      case "signup_bonus": {
        try {
          const row = await call<SignupBonusViewDto>("get_signup_bonus", { bonus_id: recordId });
          return row.version;
        } catch (err) {
          if (normalizeIpcError(err).code === "not_found") {
            return null;
          }
          throw err;
        }
      }
      case "education_course":
      case "education_funding":
      case "education_profile": {
        const overview = await call<EducationOverviewDto>("get_education_overview");
        if (register === "education_course") {
          return overview.courses.find((c) => c.id === recordId)?.version ?? null;
        }
        if (register === "education_funding") {
          return overview.funding.find((f) => f.id === recordId)?.version ?? null;
        }
        return overview.profiles.find((p) => p.id === recordId)?.version ?? null;
      }
      case "budget_line":
      case "employment":
      case "income_line": {
        const period = currentBudgetPeriod();
        const view = await call<BudgetViewDto>("get_budget_view", period);
        if (register === "budget_line") {
          return view.lines.find((r) => r.id === recordId)?.version ?? null;
        }
        if (register === "employment") {
          return view.employments.find((r) => r.id === recordId)?.version ?? null;
        }
        return view.income_lines.find((r) => r.id === recordId)?.version ?? null;
      }
      default:
        return null;
    }
  }

  return {
    getDeviceSettings: () => call<DeviceSettingsDto>("get_device_settings"),
    saveDeviceSettings: (settings) => call<void>("save_device_settings", { settings }),
    validatePassphrase: (first, second) =>
      call<PassphraseValidationDto>("validate_passphrase", { first, second }),
    createBook: (req) => call<BookStatusDto>("create_book", { req }),
    openBook: (req) => call<BookStatusDto>("open_book", { req }),
    savedCredentialsStatus: (paths, hostUrls) =>
      call<SavedCredentialsStatusDto>("saved_credentials_status", { paths, host_urls: hostUrls }),
    unlockSavedBook: (path) => call<BookStatusDto>("unlock_saved_book", { path }),
    connectSavedHosted: (req) => call<BookStatusDto>("connect_saved_hosted", { req }),
    forgetSavedCredential: (kind, target) => call<void>("forget_saved_credential", { kind, target }),
    pickBookDirectory: (mode, currentPath) =>
      call<string | null>("pick_book_directory", {
        mode,
        current_path: currentPath ?? null,
      }),
    lockBook: () => call<void>("lock_book"),
    bookStatus: () => call<BookStatusDto>("book_status"),
    listPeople: () => call<PersonDto[]>("list_people"),
    createPerson: (req) => call<PersonDto>("create_person", { req }),
    listAccounts: (filter) => call<AccountsViewDto>("list_accounts", { filter }),
    createAccount: (req) => call<AccountRowDto>("create_account", { req }),
    needsReview: () => call<NeedsReviewDto>("needs_review"),
    getNavCounts: () => call<NavCountsDto>("get_nav_counts"),
    parseMoneyInput: (input, currencyCode) =>
      call<MinorUnitsString>("parse_money_input", {
        input,
        currency_code: currencyCode,
      }),
    saveBalance: async (req, baseline) => {
      const generation = sessionGeneration;
      let currentReq = req;
      let result = await call<SaveBalanceResponseDto>("save_balance", { req: currentReq });
      if (generation !== sessionGeneration) {
        throw new StaleSessionError();
      }
      for (let attempt = 0; attempt < MAX_CONFLICT_RETRIES; attempt += 1) {
        if (
          !baseline ||
          result.outcome !== "conflict" ||
          result.row.id !== currentReq.account_id
        ) {
          break;
        }
        if (
          result.row.currency !== baseline.currency ||
          result.row.currency_scale !== baseline.currency_scale ||
          Boolean(result.row.closed_on) !== Boolean(baseline.closed_on)
        ) {
          break;
        }
        if (
          currentReq.edit.kind === "confirm_unchanged" &&
          (result.row.balance_minor ?? null) !== (baseline.balance_minor ?? null)
        ) {
          break;
        }
        const nextVersion = result.current_version ?? result.row.version;
        if (nextVersion <= currentReq.expected_version) {
          break;
        }
        currentReq = {
          ...currentReq,
          expected_version: nextVersion,
        };
        result = await call<SaveBalanceResponseDto>("save_balance", { req: currentReq });
        if (generation !== sessionGeneration) {
          throw new StaleSessionError();
        }
      }
      return result;
    },
    undoLast: () => call<UndoResponseDto>("undo_last"),
    searchBook: (query) => call<SearchHitDto[]>("search_book", { query }),
    revealSecret: (req) => call<RevealSecretDto>("reveal_secret", { req }),
    copySecretToClipboard: (req) =>
      call<CopySecretDto>("copy_secret_to_clipboard", { req }),
    openLoginUrl: (url) => call<void>("open_login_url", { url }),
    listCurrencies: () => call<CurrencyDto[]>("list_currencies"),
    upsertCurrency: (req) => call<CurrencyDto>("upsert_currency", { req }),
    listQuotes: () => call<QuoteDto[]>("list_quotes"),
    addQuote: (req) => call<QuoteDto>("add_quote", { req }),
    deleteQuote: (quoteId) => call<void>("delete_quote", { quote_id: quoteId }),
    listInvestments: (filter) =>
      call<InvestmentsViewDto>("list_investments", { filter: filter ?? null }),
    setReceivableDetail: (req) => call<ReceivableDetailDto>("set_receivable_detail", { req }),
    setExpectedInflowDetail: (req) =>
      call<ExpectedInflowUpdateDto>("set_expected_inflow_detail", { req }),
    listAccountSubtypes: (accountKind) =>
      call<AccountSubtypeDto[]>("list_account_subtypes", {
        account_kind: accountKind ?? null,
      }),
    addAccountSubtype: (req) => call<AccountSubtypeDto>("add_account_subtype", { req }),
    listRetirementAndEducation: (filter) =>
      call<RetirementEducationViewDto>("list_retirement_and_education", {
        filter: filter ?? null,
      }),
    setRetirementEducationDetail: (req) =>
      call<RetirementEducationDetailDto>("set_retirement_education_detail", { req }),
    setAccountBeneficiaries: (req) =>
      call<BeneficiaryDto[]>("set_account_beneficiaries", { req }),
    listBenefitsRecords: (personId) =>
      call<BenefitsRecordDto[]>("list_benefits_records", {
        person_id: personId ?? null,
      }),
    createBenefitsRecord: (req) => call<BenefitsRecordDto>("create_benefits_record", { req }),
    updateBenefitsRecord: (req) =>
      retryVersionedOnConflict(
        req.expected_version,
        async () => {
          const rows = await call<BenefitsRecordDto[]>("list_benefits_records", { person_id: null });
          return rows.find((r) => r.id === req.id)?.version ?? null;
        },
        (expected_version) =>
          call<BenefitsRecordDto>("update_benefits_record", {
            req: { ...req, expected_version },
          }),
        () => call<BenefitsRecordDto>("update_benefits_record", { req }),
      ),
    deleteBenefitsRecord: (id) => call<void>("delete_benefits_record", { id }),
    listLoans: (filter) => call<LoansViewDto>("list_loans", { filter: filter ?? null }),
    setLoanDetail: (req) => call<LoanRowDto>("set_loan_detail", { req }),
    listProperties: (filter) =>
      call<PropertiesViewDto>("list_properties", { filter: filter ?? null }),
    createProperty: (req) => call<PropertyRowDto>("create_property", { req }),
    updateProperty: (req) =>
      retryVersionedOnConflict(
        req.expected_version,
        () => fetchLatestPropertyVersion(req.id),
        (expected_version) =>
          call<PropertyRowDto>("update_property", { req: { ...req, expected_version } }),
        () => call<PropertyRowDto>("update_property", { req }),
      ),
    savePropertyValue: (req) => {
      const startCurrency = lastReportingCurrency;
      return retryVersionedOnConflict(
        req.expected_version,
        async () => {
          if (req.amount_minor != null && !(await verifyReportingCurrencyUnchanged(startCurrency))) {
            return null;
          }
          return fetchLatestPropertyVersion(req.property_id);
        },
        (expected_version) =>
          call<SavePropertyValueResponseDto>("save_property_value", {
            req: { ...req, expected_version },
          }),
        () => call<SavePropertyValueResponseDto>("save_property_value", { req }),
      );
    },
    netWorthOverview: (filter) =>
      call<NetWorthOverviewDto>("net_worth_overview", { filter }),
    snapshotNow: () => call<SnapshotDto>("snapshot_now"),
    deleteSnapshot: (snapshotId) => call<void>("delete_snapshot", { snapshot_id: snapshotId }),
    reviseSnapshot: (asOf) => call<SnapshotDto>("revise_snapshot", { as_of: asOf }),
    setIncludeEntities: (include) => call<boolean>("set_include_entities", { include }),
    listPolicies: (filter) => call<PolicyRowDto[]>("list_policies", { filter }),
    createPolicy: (req) => call<PolicyRowDto>("create_policy", { req }),
    updatePolicy: (req) =>
      retryVersionedOnConflict(
        req.expected_version,
        async () => {
          const rows = await call<PolicyRowDto[]>("list_policies", {
            filter: { include_entities: true },
          });
          return rows.find((r) => r.id === req.id)?.version ?? null;
        },
        (expected_version) =>
          call<PolicyRowDto>("update_policy", { req: { ...req, expected_version } }),
        () => call<PolicyRowDto>("update_policy", { req }),
      ),
    deletePolicy: (policyId) => call<void>("delete_policy", { policy_id: policyId }),
    setPolicyCoverages: (req) => call<PolicyCoverageDto[]>("set_policy_coverages", { req }),
    setPolicyBeneficiaries: (req) =>
      call<PolicyBeneficiaryDto[]>("set_policy_beneficiaries", { req }),
    savePolicyCashValue: (req) => {
      const startCurrency = lastReportingCurrency;
      return retryVersionedOnConflict(
        req.expected_version,
        async () => {
          if (req.amount_minor != null && !(await verifyReportingCurrencyUnchanged(startCurrency))) {
            return null;
          }
          const rows = await call<PolicyRowDto[]>("list_policies", {
            filter: { include_entities: true },
          });
          return rows.find((r) => r.id === req.policy_id)?.version ?? null;
        },
        (expected_version) =>
          call<SavePolicyCashValueResponseDto>("save_policy_cash_value", {
            req: { ...req, expected_version },
          }),
        () => call<SavePolicyCashValueResponseDto>("save_policy_cash_value", { req }),
      );
    },
    listVehicles: (filter) => call<VehicleRowDto[]>("list_vehicles", { filter }),
    createVehicle: (req) => call<VehicleRowDto>("create_vehicle", { req }),
    updateVehicle: (req) =>
      retryVersionedOnConflict(
        req.expected_version,
        async () => {
          const rows = await call<VehicleRowDto[]>("list_vehicles", {
            filter: { include_entities: true },
          });
          return rows.find((r) => r.id === req.id)?.version ?? null;
        },
        (expected_version) =>
          call<VehicleRowDto>("update_vehicle", { req: { ...req, expected_version } }),
        () => call<VehicleRowDto>("update_vehicle", { req }),
      ),
    deleteVehicle: (vehicleId) => call<void>("delete_vehicle", { vehicle_id: vehicleId }),
    addVehicleOdometer: (req) => call<VehicleOdometerDto>("add_vehicle_odometer", { req }),
    saveVehicleValue: (req) => {
      const startCurrency = lastReportingCurrency;
      return retryVersionedOnConflict(
        req.expected_version,
        async () => {
          if (req.amount_minor != null && !(await verifyReportingCurrencyUnchanged(startCurrency))) {
            return null;
          }
          const rows = await call<VehicleRowDto[]>("list_vehicles", {
            filter: { include_entities: true },
          });
          return rows.find((r) => r.id === req.vehicle_id)?.version ?? null;
        },
        (expected_version) =>
          call<SaveVehicleValueResponseDto>("save_vehicle_value", {
            req: { ...req, expected_version },
          }),
        () => call<SaveVehicleValueResponseDto>("save_vehicle_value", { req }),
      );
    },
    setVehicleWarranties: (req) =>
      call<VehicleWarrantyDto[]>("set_vehicle_warranties", { req }),
    listCards: (filter) => call<CardsViewDto>("list_cards", { filter: filter ?? null }),
    setCardExtras: (req) => call<CardRowDto>("set_card_extras", { req }),
    setCardPriorProducts: (req) =>
      call<CardPriorProductDto[]>("set_card_prior_products", { req }),
    setCardAuthorizedUsers: (req) =>
      call<CardAuthorizedUserDto[]>("set_card_authorized_users", { req }),
    setCardRewardRules: (req) =>
      call<CardRewardRuleDto[]>("set_card_reward_rules", { req }),
    listCashAccounts: (filter) =>
      call<CashAccountsViewDto>("list_cash_accounts", { filter: filter ?? null }),
    setCashAccountExtras: (req) =>
      call<CashAccountRowDto>("set_cash_account_extras", { req }),
    getBudgetView: (year, month) => {
      lastBudgetViewPeriod = { year, month };
      return call<BudgetViewDto>("get_budget_view", { year, month });
    },
    setStatedAnnualAfterTaxIncome: (req) =>
      retryVersionedOnConflict(
        req.expected_version,
        async () => {
          const view = await call<BudgetViewDto>("get_budget_view", currentBudgetPeriod());
          return view.budget_settings_version;
        },
        (expected_version) =>
          call<StatedAnnualIncomeDto>("set_stated_annual_after_tax_income", {
            req: { ...req, expected_version },
          }),
        () => call<StatedAnnualIncomeDto>("set_stated_annual_after_tax_income", { req }),
      ),
    createBudgetLine: (req) => call<BudgetLineDto>("create_budget_line", { req }),
    updateBudgetLine: (req) =>
      retryVersionedOnConflict(
        req.expected_version,
        async () => {
          const view = await call<BudgetViewDto>("get_budget_view", currentBudgetPeriod());
          return view.lines.find((r) => r.id === req.id)?.version ?? null;
        },
        (expected_version) =>
          call<BudgetLineDto>("update_budget_line", { req: { ...req, expected_version } }),
        () => call<BudgetLineDto>("update_budget_line", { req }),
      ),
    deleteBudgetLine: (id) => call<void>("delete_budget_line", { id }),
    copyBudgetLineFromSource: (req) =>
      retryVersionedOnConflict(
        req.expected_version,
        async () => {
          const view = await call<BudgetViewDto>("get_budget_view", currentBudgetPeriod());
          return view.lines.find((r) => r.id === req.id)?.version ?? null;
        },
        (expected_version) =>
          call<BudgetLineDto>("copy_budget_line_from_source", {
            req: { ...req, expected_version },
          }),
        () => call<BudgetLineDto>("copy_budget_line_from_source", { req }),
      ),
    createEmployment: (req) => call<EmploymentDto>("create_employment", { req }),
    updateEmployment: (req) =>
      retryVersionedOnConflict(
        req.expected_version,
        async () => {
          const view = await call<BudgetViewDto>("get_budget_view", currentBudgetPeriod());
          return view.employments.find((r) => r.id === req.id)?.version ?? null;
        },
        (expected_version) =>
          call<EmploymentDto>("update_employment", { req: { ...req, expected_version } }),
        () => call<EmploymentDto>("update_employment", { req }),
      ),
    deleteEmployment: (id) => call<void>("delete_employment", { id }),
    setPayrollSplits: (req) => call<PayrollSplitDto[]>("set_payroll_splits", { req }),
    createIncomeLine: (req) => call<IncomeLineDto>("create_income_line", { req }),
    updateIncomeLine: (req) =>
      retryVersionedOnConflict(
        req.expected_version,
        async () => {
          const view = await call<BudgetViewDto>("get_budget_view", currentBudgetPeriod());
          return view.income_lines.find((r) => r.id === req.id)?.version ?? null;
        },
        (expected_version) =>
          call<IncomeLineDto>("update_income_line", { req: { ...req, expected_version } }),
        () => call<IncomeLineDto>("update_income_line", { req }),
      ),
    deleteIncomeLine: (id) => call<void>("delete_income_line", { id }),
    listServices: () => call<ServiceDto[]>("list_services"),
    createService: (req) => call<ServiceDto>("create_service", { req }),
    updateService: (req) =>
      retryVersionedOnConflict(
        req.expected_version,
        async () => {
          const rows = await call<ServiceDto[]>("list_services");
          return rows.find((r) => r.id === req.id)?.version ?? null;
        },
        (expected_version) =>
          call<ServiceDto>("update_service", { req: { ...req, expected_version } }),
        () => call<ServiceDto>("update_service", { req }),
      ),
    deleteService: (id) => call<void>("delete_service", { id }),
    getContributionsOverview: (taxYear) => {
      lastContributionsTaxYear = taxYear;
      return call<ContributionsOverviewDto>("get_contributions_overview", { tax_year: taxYear });
    },
    seedStarterContributionLimits: (taxYear) =>
      call<SeedStarterLimitsDto>("seed_starter_contribution_limits", { tax_year: taxYear }),
    acknowledgeContributionStarterNotice: (taxYear) =>
      call<void>("acknowledge_contribution_starter_notice", { tax_year: taxYear }),
    upsertContributionLimit: (req) =>
      call<ContributionLimitDto>("upsert_contribution_limit", { req }),
    deleteContributionLimit: (id) => call<void>("delete_contribution_limit", { id }),
    addContributionEntry: (req) =>
      call<ContributionEntryDto>("add_contribution_entry", { req }),
    updateContributionEntry: (req) =>
      retryVersionedOnConflict(
        req.expected_version,
        async () => {
          const candidateYears: number[] = [];
          const addYear = (yr: number | null | undefined) => {
            if (typeof yr === "number" && !candidateYears.includes(yr)) {
              candidateYears.push(yr);
            }
          };
          addYear(req.tax_year);
          addYear(lastContributionsTaxYear);
          addYear(req.tax_year - 1);
          addYear(req.tax_year + 1);
          for (const taxYear of candidateYears) {
            const overview = await call<ContributionsOverviewDto>("get_contributions_overview", {
              tax_year: taxYear,
            });
            const found = overview.entries.find((e) => e.id === req.id);
            if (found) {
              return found.version;
            }
          }
          return null;
        },
        (expected_version) =>
          call<ContributionEntryDto>("update_contribution_entry", {
            req: { ...req, expected_version },
          }),
        () => call<ContributionEntryDto>("update_contribution_entry", { req }),
      ),
    deleteContributionEntry: (id) => call<void>("delete_contribution_entry", { id }),
    listTaxYears: () => call<TaxYearDto[]>("list_tax_years"),
    getTaxYear: (id) => call<TaxYearDto>("get_tax_year", { id }),
    createTaxYear: (req) => call<TaxYearDto>("create_tax_year", { req }),
    deleteTaxYear: (id) => call<void>("delete_tax_year", { id }),
    addTaxInstallment: (req) => call<TaxInstallmentDto>("add_tax_installment", { req }),
    updateTaxInstallment: (req) =>
      retryVersionedOnConflict(
        req.expected_version,
        async () => {
          const years = await call<TaxYearDto[]>("list_tax_years");
          for (const yr of years) {
            const found = yr.installments.find((i) => i.id === req.id);
            if (found) return found.version;
          }
          return null;
        },
        (expected_version) =>
          call<TaxInstallmentDto>("update_tax_installment", { req: { ...req, expected_version } }),
        () => call<TaxInstallmentDto>("update_tax_installment", { req }),
      ),
    deleteTaxInstallment: (id) => call<void>("delete_tax_installment", { id }),
    addTaxPayment: (req) => call<TaxPaymentDto>("add_tax_payment", { req }),
    updateTaxPayment: (req) =>
      retryVersionedOnConflict(
        req.expected_version,
        async () => {
          const years = await call<TaxYearDto[]>("list_tax_years");
          for (const yr of years) {
            const found = yr.payments.find((p) => p.id === req.id);
            if (found) return found.version;
          }
          return null;
        },
        (expected_version) =>
          call<TaxPaymentDto>("update_tax_payment", { req: { ...req, expected_version } }),
        () => call<TaxPaymentDto>("update_tax_payment", { req }),
      ),
    deleteTaxPayment: (id) => call<void>("delete_tax_payment", { id }),
    listPinnedLinks: (taxYearId) =>
      call<PinnedLinkDto[]>("list_pinned_links", { tax_year_id: taxYearId ?? null }),
    createPinnedLink: (req) => call<PinnedLinkDto>("create_pinned_link", { req }),
    updatePinnedLink: (req) =>
      retryVersionedOnConflict(
        req.expected_version,
        async () => {
          const links = await call<PinnedLinkDto[]>("list_pinned_links", { tax_year_id: null });
          return links.find((l) => l.id === req.id)?.version ?? null;
        },
        (expected_version) =>
          call<PinnedLinkDto>("update_pinned_link", { req: { ...req, expected_version } }),
        () => call<PinnedLinkDto>("update_pinned_link", { req }),
      ),
    deletePinnedLink: (id) => call<void>("delete_pinned_link", { id }),
    listLoyaltyPrograms: () => call<LoyaltyProgramDto[]>("list_loyalty_programs"),
    createLoyaltyProgram: (req) => call<LoyaltyProgramDto>("create_loyalty_program", { req }),
    updateLoyaltyProgram: (req) =>
      retryVersionedOnConflict(
        req.expected_version,
        async () => {
          const rows = await call<LoyaltyProgramDto[]>("list_loyalty_programs");
          return rows.find((r) => r.id === req.id)?.version ?? null;
        },
        (expected_version) =>
          call<LoyaltyProgramDto>("update_loyalty_program", { req: { ...req, expected_version } }),
        () => call<LoyaltyProgramDto>("update_loyalty_program", { req }),
      ),
    deleteLoyaltyProgram: (id) => call<void>("delete_loyalty_program", { id }),
    saveLoyaltyBalance: (req) =>
      retryVersionedOnConflict(
        req.expected_version,
        async () => {
          const rows = await call<LoyaltyProgramDto[]>("list_loyalty_programs");
          return rows.find((r) => r.id === req.program_id)?.version ?? null;
        },
        (expected_version) =>
          call<LoyaltyProgramDto>("save_loyalty_balance", { req: { ...req, expected_version } }),
        () => call<LoyaltyProgramDto>("save_loyalty_balance", { req }),
      ),
    recordLoyaltyActivity: (req) =>
      retryVersionedOnConflict(
        req.expected_version,
        async () => {
          const rows = await call<LoyaltyProgramDto[]>("list_loyalty_programs");
          return rows.find((r) => r.id === req.program_id)?.version ?? null;
        },
        (expected_version) =>
          call<LoyaltyProgramDto>("record_loyalty_activity", {
            req: { ...req, expected_version },
          }),
        () => call<LoyaltyProgramDto>("record_loyalty_activity", { req }),
      ),
    transferLoyaltyPoints: (req) =>
      call<LoyaltyTransferResultDto>("transfer_loyalty_points", { req }),
    listLoyaltyActivities: (programId) =>
      call<LoyaltyActivityDto[]>("list_loyalty_activities", { program_id: programId ?? null }),
    listIdentityDocuments: (personId) =>
      call<IdentityDocumentDto[]>("list_identity_documents", { person_id: personId ?? null }),
    createIdentityDocument: (req) =>
      call<IdentityDocumentDto>("create_identity_document", { req }),
    updateIdentityDocument: (req) =>
      retryVersionedOnConflict(
        req.expected_version,
        async () => {
          const rows = await call<IdentityDocumentDto[]>("list_identity_documents", {
            person_id: null,
          });
          return rows.find((r) => r.id === req.id)?.version ?? null;
        },
        (expected_version) =>
          call<IdentityDocumentDto>("update_identity_document", {
            req: { ...req, expected_version },
          }),
        () => call<IdentityDocumentDto>("update_identity_document", { req }),
      ),
    deleteIdentityDocument: (id) => call<void>("delete_identity_document", { id }),
    listCreditScores: (personId) =>
      call<CreditScoreDto[]>("list_credit_scores", { person_id: personId ?? null }),
    listLatestCreditScores: (personId) =>
      call<CreditScoreDto[]>("list_latest_credit_scores", { person_id: personId ?? null }),
    addCreditScore: (req) => call<CreditScoreDto>("add_credit_score", { req }),
    updateCreditScore: (req) =>
      retryVersionedOnConflict(
        req.expected_version,
        async () => {
          const rows = await call<CreditScoreDto[]>("list_credit_scores", { person_id: null });
          return rows.find((r) => r.id === req.id)?.version ?? null;
        },
        (expected_version) =>
          call<CreditScoreDto>("update_credit_score", { req: { ...req, expected_version } }),
        () => call<CreditScoreDto>("update_credit_score", { req }),
      ),
    deleteCreditScore: (id) => call<void>("delete_credit_score", { id }),
    getAgenda: (asOf, personId) =>
      call<AgendaViewDto>("get_agenda", {
        as_of: asOf ?? null,
        person_id: personId ?? null,
      }),
    getAgendaSettings: () => call<AgendaSettingsDto>("get_agenda_settings"),
    updateAgendaSettings: async (req) => {
      const generation = sessionGeneration;
      const baseline =
        lastAgendaSettings && lastAgendaSettings.version === req.expected_version
          ? lastAgendaSettings
          : null;
      let currentReq = req;
      for (let attempt = 0; attempt <= MAX_CONFLICT_RETRIES; attempt += 1) {
        try {
          const saved = await call<AgendaSettingsDto>("update_agenda_settings", {
            req: currentReq,
          });
          if (generation !== sessionGeneration) {
            throw new StaleSessionError();
          }
          return saved;
        } catch (err) {
          if (generation !== sessionGeneration) {
            throw new StaleSessionError();
          }
          if (attempt >= MAX_CONFLICT_RETRIES || !isConflictIpcError(err) || !baseline) {
            throw err;
          }
          const latest = await call<AgendaSettingsDto>("get_agenda_settings");
          if (generation !== sessionGeneration) {
            throw new StaleSessionError();
          }
          if (latest.version <= currentReq.expected_version) {
            throw err;
          }
          const fields = [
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
            "notifications_enabled",
          ] as const;
          const rebased: UpdateAgendaSettingsReq = {
            expected_version: latest.version,
            document_expiry_days: latest.document_expiry_days,
            policy_renewal_days: latest.policy_renewal_days,
            warranty_days: latest.warranty_days,
            warranty_miles: latest.warranty_miles,
            promo_rate_days: latest.promo_rate_days,
            signup_bonus_days: latest.signup_bonus_days,
            annual_fee_days: latest.annual_fee_days,
            tax_installment_days: latest.tax_installment_days,
            rate_lock_days: latest.rate_lock_days,
            manual_premium_days: latest.manual_premium_days,
            notifications_enabled: latest.notifications_enabled,
          };
          for (const field of fields) {
            const userChanged = currentReq[field] !== baseline[field];
            if (!userChanged) {
              continue;
            }
            const remoteChanged = latest[field] !== baseline[field];
            if (remoteChanged && latest[field] !== currentReq[field]) {
              // Both devices modified the same setting concurrently; abort retry and let UI refresh cleanly.
              throw err;
            }
            (rebased as unknown as Record<string, unknown>)[field] = currentReq[field];
          }
          currentReq = rebased;
        }
      }
      throw new IpcClientError("conflict");
    },
    syncAgendaNotifications: (asOf, labels) =>
      call<NotificationSyncDto>("sync_agenda_notifications", {
        as_of: asOf ?? null,
        ...(labels ? { labels } : {}),
      }),
    listCustomColumnDefs: (register) =>
      call<CustomColumnDefDto[]>("list_custom_column_defs", { register: register ?? null }),
    createCustomColumnDef: (req) =>
      call<CustomColumnDefDto>("create_custom_column_def", { req }),
    updateCustomColumnDef: (req) =>
      retryVersionedOnConflict(
        req.expected_version,
        async () => {
          const defs = await call<CustomColumnDefDto[]>("list_custom_column_defs", {
            register: null,
          });
          return defs.find((d) => d.id === req.id)?.version ?? null;
        },
        (expected_version) =>
          call<CustomColumnDefDto>("update_custom_column_def", {
            req: { ...req, expected_version },
          }),
        () => call<CustomColumnDefDto>("update_custom_column_def", { req }),
      ),
    deleteCustomColumnDef: (id) => call<void>("delete_custom_column_def", { id }),
    listCustomColumnValues: (register, recordId) =>
      call<CustomColumnValueDto[]>("list_custom_column_values", {
        register,
        record_id: recordId ?? null,
      }),
    setCustomColumnValue: (req) =>
      retryVersionedOnConflict(
        req.expected_version,
        async () => {
          const defs = await call<CustomColumnDefDto[]>("list_custom_column_defs", {
            register: null,
          });
          const def = defs.find((d) => d.id === req.column_def_id);
          if (!def) {
            return null;
          }
          return fetchLatestRecordVersionForRegister(def.register, req.record_id);
        },
        (expected_version) =>
          call<CustomColumnValueDto | null>("set_custom_column_value", {
            req: { ...req, expected_version },
          }),
        () => call<CustomColumnValueDto | null>("set_custom_column_value", { req }),
      ),
    listAttachmentsMeta: (recordTable, recordId) =>
      call<AttachmentMetaDto[]>("list_attachments_meta", {
        record_table: recordTable ?? null,
        record_id: recordId ?? null,
      }),
    addAttachment: (req) => call<AttachmentMetaDto>("add_attachment", { req }),
    readAttachmentBytes: (attachmentId) =>
      call<AttachmentPayloadDto>("read_attachment_bytes", { attachment_id: attachmentId }),
    deleteAttachment: (attachmentId) =>
      call<void>("delete_attachment", { attachment_id: attachmentId }),
    getAboutInfo: () => call<AboutInfoDto>("get_about_info"),
    getMcpInfo: () => call<McpInfoDto>("get_mcp_info"),
    getLicenseText: () => call<string>("get_license_text"),
    backupBook: (destPath) => call<BackupResultDto>("backup_book", { dest_path: destPath }),
    listExportableRegisters: () =>
      call<ExportableRegistersDto>("list_exportable_registers"),
    exportRegisterCsv: (req) => call<ExportRegisterCsvDto>("export_register_csv", { req }),
    connectHosted: (req) => call<BookStatusDto>("connect_hosted", { req }),
    unlockFromKeychain: () => call<BookStatusDto>("unlock_from_keychain"),
    clearMobileKeychainToken: () => call<void>("clear_mobile_keychain_token"),
    hostedRequestBackup: () => call<HostedBackupResultDto>("hosted_request_backup"),
    updateAccountNotes: (accountId, notes, expectedVersion) =>
      retryVersionedOnConflict(
        expectedVersion,
        () => fetchLatestAccountVersion(accountId),
        (nextVersion) =>
          call<AccountRowDto>("update_account_notes", {
            account_id: accountId,
            notes: notes ?? null,
            expected_version: nextVersion,
          }),
        () =>
          call<AccountRowDto>("update_account_notes", {
            account_id: accountId,
            notes: notes ?? null,
            expected_version: expectedVersion,
          }),
      ),
    updateAccount: (accountId, patch) =>
      retryVersionedOnConflict(
        patch.expected_version,
        () => fetchLatestAccountVersion(accountId),
        (expected_version) =>
          call<AccountRowDto>("update_account", {
            account_id: accountId,
            patch: { ...patch, expected_version },
          }),
        () => call<AccountRowDto>("update_account", { account_id: accountId, patch }),
      ),
    setAccountSecretNote: (accountId, secretNote, expectedVersion) =>
      retryVersionedOnConflict(
        expectedVersion,
        () => fetchLatestAccountVersion(accountId),
        (nextVersion) =>
          call<AccountRowDto>("set_account_secret_note", {
            account_id: accountId,
            secret_note: secretNote ?? null,
            expected_version: nextVersion,
          }),
        () =>
          call<AccountRowDto>("set_account_secret_note", {
            account_id: accountId,
            secret_note: secretNote ?? null,
            expected_version: expectedVersion,
          }),
      ),
    closeAccount: (accountId, closedOn, expectedVersion) =>
      retryVersionedOnConflict(
        expectedVersion,
        () => fetchLatestAccountVersion(accountId),
        (nextVersion) =>
          call<AccountRowDto>("close_account", {
            account_id: accountId,
            closed_on: closedOn,
            expected_version: nextVersion,
          }),
        () =>
          call<AccountRowDto>("close_account", {
            account_id: accountId,
            closed_on: closedOn,
            expected_version: expectedVersion,
          }),
      ),
    reopenAccount: (accountId, expectedVersion) =>
      retryVersionedOnConflict(
        expectedVersion,
        () => fetchLatestAccountVersion(accountId),
        (nextVersion) =>
          call<AccountRowDto>("reopen_account", {
            account_id: accountId,
            expected_version: nextVersion,
          }),
        () =>
          call<AccountRowDto>("reopen_account", {
            account_id: accountId,
            expected_version: expectedVersion,
          }),
      ),
    deleteAccount: (accountId, expectedVersion) =>
      call<void>("delete_account", {
        account_id: accountId,
        expected_version: expectedVersion,
      }),
    getPerson: (personId) => call<PersonDetailDto>("get_person", { person_id: personId }),
    updatePerson: (personId, patch) =>
      call<PersonDetailDto>("update_person", { person_id: personId, patch }),
    archivePerson: (personId) =>
      call<PersonDetailDto>("archive_person", { person_id: personId }),
    unarchivePerson: (personId) =>
      call<PersonDetailDto>("unarchive_person", { person_id: personId }),
    deletePerson: (personId) => call<void>("delete_person", { person_id: personId }),
    listSignupBonuses: (accountId, status) =>
      call<SignupBonusViewDto[]>("list_signup_bonuses", {
        account_id: accountId ?? null,
        status: status ?? null,
      }),
    getSignupBonus: (bonusId) =>
      call<SignupBonusViewDto>("get_signup_bonus", { bonus_id: bonusId }),
    createSignupBonus: (input) =>
      call<SignupBonusViewDto>("create_signup_bonus", { input }),
    updateSignupBonus: (bonusId, patch) =>
      retryVersionedOnConflict(
        patch.expected_version,
        async () => {
          try {
            const latest = await call<SignupBonusViewDto>("get_signup_bonus", {
              bonus_id: bonusId,
            });
            return latest.version;
          } catch (err) {
            if (normalizeIpcError(err).code === "not_found") {
              return null;
            }
            throw err;
          }
        },
        (expected_version) =>
          call<SignupBonusViewDto>("update_signup_bonus", {
            bonus_id: bonusId,
            patch: { ...patch, expected_version },
          }),
        () => call<SignupBonusViewDto>("update_signup_bonus", { bonus_id: bonusId, patch }),
      ),
    deleteSignupBonus: (bonusId) =>
      call<void>("delete_signup_bonus", { bonus_id: bonusId }),
    upsertSignupBonusRequirement: (bonusId, input) =>
      call<SignupBonusViewDto>("upsert_signup_bonus_requirement", {
        bonus_id: bonusId,
        input,
      }),
    updateSignupBonusRequirementProgress: (requirementId, progress) =>
      call<SignupBonusViewDto>("update_signup_bonus_requirement_progress", {
        requirement_id: requirementId,
        current_amount_minor: progress.current_amount_minor ?? null,
        current_count: progress.current_count ?? null,
        completed: progress.completed ?? null,
      }),
    deleteSignupBonusRequirement: (requirementId) =>
      call<SignupBonusViewDto>("delete_signup_bonus_requirement", {
        requirement_id: requirementId,
      }),
    getEducationOverview: (personId) =>
      call<EducationOverviewDto>("get_education_overview", {
        person_id: personId ?? null,
      }),
    listEducationProfiles: (personId) =>
      call<EducationProfileDto[]>("list_education_profiles", {
        person_id: personId ?? null,
      }),
    createEducationProfile: (input) =>
      call<EducationProfileDto>("create_education_profile", { input }),
    updateEducationProfile: (profileId, patch) =>
      retryVersionedOnConflict(
        patch.expected_version,
        async () => {
          const rows = await call<EducationProfileDto[]>("list_education_profiles", {
            person_id: null,
          });
          return rows.find((r) => r.id === profileId)?.version ?? null;
        },
        (expected_version) =>
          call<EducationProfileDto>("update_education_profile", {
            profile_id: profileId,
            patch: { ...patch, expected_version },
          }),
        () =>
          call<EducationProfileDto>("update_education_profile", {
            profile_id: profileId,
            patch,
          }),
      ),
    deleteEducationProfile: (profileId) =>
      call<void>("delete_education_profile", { profile_id: profileId }),
    listEducationCourses: (personId, profileId, status) =>
      call<EducationCourseDto[]>("list_education_courses", {
        person_id: personId ?? null,
        profile_id: profileId ?? null,
        status: status ?? null,
      }),
    createEducationCourse: (input) =>
      call<EducationCourseDto>("create_education_course", { input }),
    updateEducationCourse: (courseId, patch) =>
      retryVersionedOnConflict(
        patch.expected_version,
        async () => {
          const rows = await call<EducationCourseDto[]>("list_education_courses", {
            person_id: null,
            profile_id: null,
            status: null,
          });
          return rows.find((r) => r.id === courseId)?.version ?? null;
        },
        (expected_version) =>
          call<EducationCourseDto>("update_education_course", {
            course_id: courseId,
            patch: { ...patch, expected_version },
          }),
        () =>
          call<EducationCourseDto>("update_education_course", {
            course_id: courseId,
            patch,
          }),
      ),
    deleteEducationCourse: (courseId) =>
      call<void>("delete_education_course", { course_id: courseId }),
    listEducationFunding: (personId, kind) =>
      call<EducationFundingDto[]>("list_education_funding", {
        person_id: personId ?? null,
        kind: kind ?? null,
      }),
    createEducationFunding: (input) =>
      call<EducationFundingDto>("create_education_funding", { input }),
    updateEducationFunding: (fundingId, patch) =>
      retryVersionedOnConflict(
        patch.expected_version,
        async () => {
          const rows = await call<EducationFundingDto[]>("list_education_funding", {
            person_id: null,
            kind: null,
          });
          return rows.find((r) => r.id === fundingId)?.version ?? null;
        },
        (expected_version) =>
          call<EducationFundingDto>("update_education_funding", {
            funding_id: fundingId,
            patch: { ...patch, expected_version },
          }),
        () =>
          call<EducationFundingDto>("update_education_funding", {
            funding_id: fundingId,
            patch,
          }),
      ),
    deleteEducationFunding: (fundingId) =>
      call<void>("delete_education_funding", { funding_id: fundingId }),
    updateBookSettings: (patch) =>
      call<BookSettingsSummaryDto>("update_book_settings", { patch }),
    listAuditLog: (filter) =>
      call<AuditLogEntryDto[]>("list_audit_log", { filter: filter ?? null }),
    bookHealthCheck: () => call<BookHealthReportDto>("book_health_check"),
    listBalanceObservations: (accountId, limit) =>
      call<BalanceObservationDto[]>("list_balance_observations", {
        account_id: accountId,
        limit: limit ?? null,
      }),
  };
}

export function createIdempotencyKey(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  const bytes = new Uint8Array(16);
  if (typeof crypto !== "undefined" && typeof crypto.getRandomValues === "function") {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export const defaultClient: CaiShenClient = createClient(tauriTransport);
