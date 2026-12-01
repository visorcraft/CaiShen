import type { DensityMode, ThemeId } from "@/themes/themes";

/** Decimal integer string representing signed i64 minor units (never JS number). */
export type MinorUnitsString = string;

export type StalenessCode = "unknown" | "fresh" | "aging" | "stale";

export type BucketCode =
  | "cash"
  | "invested"
  | "retirement"
  | "real_estate"
  | "other_asset"
  | "liability";

export type PersonKind = "adult" | "minor" | "entity";

export type AccountKind =
  | "checking"
  | "savings"
  | "cash"
  | "gift_card"
  | "credit_card"
  | "debit_card"
  | "brokerage"
  | "crypto_exchange"
  | "crypto_wallet"
  | "receivable"
  | "expected_inflow"
  | "other_asset"
  | "retirement"
  | "education"
  | "loan";

export type ViewMode = "boxes" | "spreadsheet";

export type DateDisplayFormat = "locale" | "iso" | "us" | "eu";

export type AccountStatusDefault = "open" | "closed" | "all";

export type MaskAmountsMode = "hover_peek" | "no_peek";

export interface RegisterLayoutDto {
  order: string[];
  hidden: string[];
  widths: Record<string, number>;
}

export interface RecentHostedBookDto {
  url: string;
  trust_public_roots: boolean;
  trusted_cert_pem?: string | null;
}

export interface DeviceSettingsDto {
  theme: ThemeId;
  language: string;
  high_contrast: boolean;
  reduced_motion: boolean;
  density: DensityMode;
  register_layouts: Record<string, RegisterLayoutDto>;
  recent_books?: string[];
  recent_hosted_books?: RecentHostedBookDto[];
  last_opened_mode?: BookMode | null;
  view_mode?: ViewMode;
  default_start_screen?: string;
  default_account_status?: AccountStatusDefault;
  show_zero_balances?: boolean;
  show_sidebar_counts?: boolean;
  hidden_nav_screens?: string[];
  contributions_ignored_person_ids?: number[];
  ignored_person_ids_by_screen?: Record<string, number[]>;
  auto_collapse_sidebar_in_spreadsheet?: boolean;
  auto_collapse_header_in_spreadsheet?: boolean;
  confirm_before_delete?: boolean;
  inline_quick_save_on_enter?: boolean;
  date_format?: DateDisplayFormat;
  mask_amounts?: boolean;
  mask_amounts_mode?: MaskAmountsMode;
  clipboard_clear_seconds?: number;
}

export interface PassphraseValidationDto {
  ok: boolean;
  error?: "empty" | "too_short" | "mismatch" | null;
}

export interface CreateBookReq {
  path: string;
  passphrase: string;
  confirmed: string;
  acknowledged_loss: boolean;
  time_zone: string;
}

export interface OpenBookReq {
  path: string;
  passphrase: string;
  remember_passphrase?: boolean;
}

export type DirectoryPickerMode = "open" | "create" | "backup" | "save_csv";

export type BookMode = "embedded" | "hosted";

export type UpgradeSide = "client" | "server";

export interface SchemaMismatchDto {
  client_version: number;
  book_version: number;
  upgrade_side: UpgradeSide;
}

export interface BookStatusDto {
  unlocked: boolean;
  path?: string | null;
  time_zone?: string | null;
  idle_minutes: number;
  reporting_currency: string;
  reporting_scale?: number | null;
  fresh_days?: number | null;
  aging_days?: number | null;
  include_entities?: boolean | null;
  sidebar_layout?: string[];
  today?: string | null;
  mode?: BookMode;
  host_url?: string | null;
  schema_mismatch?: SchemaMismatchDto | null;
  disconnected?: boolean;
  is_mobile?: boolean;
  keychain_has_token?: boolean;
}

export interface ConnectHostedReq {
  url: string;
  token: string;
  trusted_cert_pem: string;
  trust_public_roots?: boolean;
  save_to_keychain?: boolean;
}

export interface SavedCredentialsStatusDto {
  available: boolean;
  saved_book_paths: string[];
  saved_host_urls: string[];
}

export interface ConnectSavedHostedReq {
  url: string;
  trusted_cert_pem: string;
  trust_public_roots: boolean;
}

export interface HostedBackupResultDto {
  backup_completed: boolean;
}

export interface PersonDto {
  id: number;
  legal_name: string;
  preferred_name: string;
  kind: PersonKind;
  color: string;
  relationship?: string | null;
  archived: boolean;
}

export interface CreatePersonReq {
  legal_name: string;
  preferred_name: string;
  kind: PersonKind;
  color: string;
  relationship?: string | null;
}

export interface RegisterFilterDto {
  person_id?: number | null;
  include_closed?: boolean;
  include_entities?: boolean | null;
  kinds?: string[] | null;
  bucket?: BucketCode | null;
  as_of?: string | null;
  filter_field?: string | null;
  filter_value?: string | null;
  sort_by?: string | null;
  sort_desc?: boolean;
}

export interface AccountRowDto {
  id: number;
  name: string;
  kind: AccountKind | string;
  subtype?: string | null;
  currency: string;
  currency_scale: number;
  bucket: BucketCode | string;
  business: boolean;
  counts_toward_net_worth: boolean;
  opened_on?: string | null;
  closed_on?: string | null;
  last_checked?: string | null;
  balance_minor?: MinorUnitsString | null;
  converted_balance_minor?: MinorUnitsString | null;
  staleness: StalenessCode;
  version: number;
  last4?: string | null;
  account_number?: string | null;
  credit_limit_minor?: MinorUnitsString | null;
  pending_amount_minor?: MinorUnitsString | null;
  annual_fee_minor?: MinorUnitsString | null;
  utilization?: number | null;
  due_day?: number | null;
  statement_close_day?: number | null;
  login_id?: number | null;
  login_url?: string | null;
  login_username?: string | null;
  notes?: string | null;
  has_secret_note: boolean;
  owner_ids: number[];
  owner_names: string[];
  primary_owner_color?: string | null;
  is_joint: boolean;
}

export interface FooterDto {
  visible_total_minor: MinorUnitsString;
  person_share_minor?: MinorUnitsString | null;
  household_total_minor: MinorUnitsString;
  visible_excluded_count: number;
  household_excluded_count: number;
  credit_limit_total_minor: MinorUnitsString;
  pending_total_minor: MinorUnitsString;
  annual_fee_total_minor: MinorUnitsString;
  open_card_balance_total_minor?: MinorUnitsString | null;
}

export interface SnapshotBucketDto {
  bucket: string;
  total_minor: MinorUnitsString;
}

export interface SnapshotGapDto {
  account_id?: number | null;
  property_id?: number | null;
  reason: string;
  label?: string | null;
}

export interface SnapshotDto {
  id: number;
  as_of: string;
  origin: "computed" | "imported" | string;
  revised: boolean;
  include_entities: boolean;
  unallocated_minor: MinorUnitsString;
  buckets: SnapshotBucketDto[];
  total_minor: MinorUnitsString;
  gaps: SnapshotGapDto[];
}

export interface AccountsViewDto {
  rows: AccountRowDto[];
  footer: FooterDto;
  snapshot?: SnapshotDto | null;
  filterable_fields: string[];
}

export interface CreateAccountReq {
  name: string;
  kind: AccountKind | string;
  subtype?: string | null;
  primary_owner_id: number;
  additional_owner_ids: number[];
  currency: string;
  bucket?: BucketCode | null;
  credit_limit_minor?: MinorUnitsString | null;
  annual_fee_minor?: MinorUnitsString | null;
  due_day?: number | null;
  statement_close_day?: number | null;
  login_url?: string | null;
  login_username?: string | null;
  notes?: string | null;
  secret_note?: string | null;
  last4?: string | null;
  business?: boolean | null;
}

export interface NeedsReviewDto {
  rows: AccountRowDto[];
  footer: FooterDto;
  snapshot?: SnapshotDto | null;
  today: string;
}

export interface NavCountsDto {
  review_count: number;
  agenda_count: number;
  register_count: number;
  credit_cards_count: number;
  bank_accounts_count: number;
  investments_count: number;
  retirement_count: number;
  education_count: number;
  benefits_count: number;
  assets_property_count: number;
  insurance_count: number;
  budget_count: number;
  contributions_count: number;
  tax_count: number;
  loyalty_count: number;
  identity_count: number;
  net_worth_count: number;
}

export interface BalanceObservationDto {
  id: number;
  account_id: number;
  amount_minor?: MinorUnitsString | null;
  currency_code: string;
  as_of: string;
  recorded_at: number;
  source: string;
  correction_of?: number | null;
}

export type BalanceEditDto =
  | {
      kind: "set";
      amount_minor: MinorUnitsString | null;
      as_of: string;
    }
  | {
      kind: "confirm_unchanged";
    };

export interface SaveBalanceReq {
  account_id: number;
  expected_version: number;
  idempotency_key: string;
  edit: BalanceEditDto;
}

export interface SaveBalanceResponseDto {
  outcome: "applied" | "confirmed" | "replay" | "conflict";
  current_version?: number | null;
  row: AccountRowDto;
  footer: FooterDto;
  snapshot?: SnapshotDto | null;
}

export interface UndoResponseDto {
  status: "undone" | "refused";
  reason?: "empty" | "version_mismatch" | null;
  row?: AccountRowDto | null;
  footer?: FooterDto | null;
  snapshot?: SnapshotDto | null;
}

export interface SearchHitDto {
  table: string;
  record_id: number;
  field: string;
  label: string;
  snippet?: string | null;
}

export type SecretEntity =
  | "account"
  | "login"
  | "person"
  | "retirement_education_detail"
  | "policy"
  | "vehicle"
  | "card_extras"
  | "cash_account_extras"
  | "service"
  | "tax_payment"
  | "identity_document"
  | "education_profile";

export interface SecretFieldReq {
  entity: SecretEntity;
  id: number;
  field: string;
}

export interface RevealSecretDto {
  value: string | null;
}

export interface CopySecretDto {
  copied: boolean;
  auto_clear_supported: boolean;
  clear_after_seconds: number;
}

export const KNOWN_IPC_ERROR_CODE_LIST = [
  "empty",
  "too_short",
  "mismatch",
  "loss_not_acknowledged",
  "wrong_passphrase",
  "locked",
  "book_busy",
  "directory_not_empty",
  "conflict",
  "person_in_use",
  "secret_field_not_filterable",
  "invalid_constraint",
  "invalid_money",
  "money_overflow",
  "bad_ratio",
  "invalid_url",
  "invalid_date",
  "not_found",
  "migration",
  "internal",
  "secrets_export_confirmation_required",
  "insecure_scheme",
  "redirect_rejected",
  "certificate_rejected",
  "unauthorized",
  "rate_limited",
  "disconnected",
  "schema_mismatch",
  "keychain_unlock_required",
  "keychain_unavailable",
  "hosted_mode_unsupported",
  "import_blocked_unclassified",
  "import_blocked_conflict",
  "import_already_populated",
  "import_parse",
] as const;

export type KnownIpcErrorCode = (typeof KNOWN_IPC_ERROR_CODE_LIST)[number];

export type IpcErrorCode = KnownIpcErrorCode | (string & {});

export interface IpcErrorPayload {
  code: IpcErrorCode;
  details?: Record<string, unknown>;
}

export interface CurrencyDto {
  code: string;
  scale: number;
}

export interface UpsertCurrencyReq {
  code: string;
  scale: number;
}

export interface QuoteDto {
  id: number;
  base_code: string;
  quote_currency: string;
  numerator: string;
  denominator: string;
  as_of: string;
}

export interface AddQuoteReq {
  base_code: string;
  quote_currency: string;
  numerator: string;
  denominator: string;
  as_of: string;
}

export type ExpectedInflowStatus = "open" | "received";

export interface InvestmentRowDto {
  account: AccountRowDto;
  counterparty_name?: string | null;
  inflow_reason?: string | null;
  inflow_tax_year?: number | null;
  inflow_status?: ExpectedInflowStatus | string | null;
  inflow_received_on?: string | null;
  missing_quote: boolean;
}

export interface InvestmentsViewDto {
  rows: InvestmentRowDto[];
  footer: FooterDto;
  snapshot?: SnapshotDto | null;
}

export interface SetReceivableDetailReq {
  account_id: number;
  counterparty_name: string;
}

export interface ReceivableDetailDto {
  account_id: number;
  counterparty_name: string;
}

export interface SetExpectedInflowDetailReq {
  account_id: number;
  reason?: string | null;
  tax_year?: number | null;
  status: ExpectedInflowStatus;
  received_on?: string | null;
}

export interface ExpectedInflowDetailDto {
  account_id: number;
  reason?: string | null;
  tax_year?: number | null;
  status: ExpectedInflowStatus | string;
  received_on?: string | null;
}

export interface ExpectedInflowUpdateDto {
  detail: ExpectedInflowDetailDto;
  footer: FooterDto;
  snapshot?: SnapshotDto | null;
}

export interface AccountSubtypeDto {
  id: number;
  account_kind: "retirement" | "education" | string;
  code: string;
  label: string;
  seeded: boolean;
}

export interface AddAccountSubtypeReq {
  account_kind: "retirement" | "education";
  code: string;
  label: string;
}

export interface BeneficiaryInputDto {
  person_id: number;
  percent_bps?: number | null;
}

export interface BeneficiaryDto {
  id: number;
  account_id: number;
  person_id: number;
  person_name: string;
  percent_bps?: number | null;
}

export interface SetRetirementEducationDetailReq {
  account_id: number;
  account_number?: string | null;
  clear_account_number?: boolean;
  last4?: string | null;
  custodian_person_id?: number | null;
  accepts_employer_contributions: boolean;
}

export interface RetirementEducationDetailDto {
  account_id: number;
  has_account_number: boolean;
  account_number?: string | null;
  custodian_person_id?: number | null;
  custodian_name?: string | null;
  accepts_employer_contributions: boolean;
}

export interface SetAccountBeneficiariesReq {
  account_id: number;
  beneficiaries: BeneficiaryInputDto[];
}

export interface RetirementEducationRowDto {
  account: AccountRowDto;
  subtype_id?: number | null;
  subtype_label?: string | null;
  has_account_number: boolean;
  account_number?: string | null;
  custodian_person_id?: number | null;
  custodian_name?: string | null;
  accepts_employer_contributions: boolean;
  beneficiaries: BeneficiaryDto[];
  ytd_employee_contributions_minor: MinorUnitsString;
  shared_owner_room_minor?: MinorUnitsString | null;
}

export interface RetirementEducationViewDto {
  rows: RetirementEducationRowDto[];
  footer: FooterDto;
  snapshot?: SnapshotDto | null;
}

export interface BenefitsRecordDto {
  id: number;
  person_id: number;
  person_name: string;
  program_name: string;
  login_id?: number | null;
  login_username?: string | null;
  login_url?: string | null;
  notes?: string | null;
  version: number;
}

export interface CreateBenefitsRecordReq {
  person_id: number;
  program_name: string;
  login_url?: string | null;
  login_username?: string | null;
  notes?: string | null;
}

export interface UpdateBenefitsRecordReq {
  id: number;
  expected_version: number;
  person_id: number;
  program_name: string;
  login_url?: string | null;
  login_username?: string | null;
  notes?: string | null;
}

export type CadenceCode =
  | "weekly"
  | "biweekly"
  | "semimonthly"
  | "monthly"
  | "quarterly"
  | "annual";

export type PropertyKind = "primary_residence" | "rental" | "land" | "other";

export interface LoanRowDto {
  account: AccountRowDto;
  interest_rate_bps?: number | null;
  payment_amount_minor?: MinorUnitsString | null;
  payment_cadence?: CadenceCode | string | null;
  next_due_on?: string | null;
  original_amount_minor?: MinorUnitsString | null;
  payoff_payment_amount_minor?: MinorUnitsString | null;
  payoff_cadence?: CadenceCode | string | null;
  payoff_target_date?: string | null;
  linked_property_id?: number | null;
  linked_property_nickname?: string | null;
  linked_vehicle_id?: number | null;
}

export interface LoansViewDto {
  rows: LoanRowDto[];
  footer: FooterDto;
  snapshot?: SnapshotDto | null;
}

export interface SetLoanDetailReq {
  account_id: number;
  interest_rate_bps?: number | null;
  payment_amount_minor?: MinorUnitsString | null;
  payment_cadence?: string | null;
  next_due_on?: string | null;
  original_amount_minor?: MinorUnitsString | null;
  payoff_payment_amount_minor?: MinorUnitsString | null;
  payoff_cadence?: string | null;
  payoff_target_date?: string | null;
  linked_property_id?: number | null;
  linked_vehicle_id?: number | null;
}

export interface PropertyFilterDto {
  person_id?: number | null;
  include_closed?: boolean;
  include_entities?: boolean | null;
}

export interface PropertyRowDto {
  id: number;
  nickname: string;
  kind: PropertyKind | string;
  street?: string | null;
  locality?: string | null;
  region?: string | null;
  postal_code?: string | null;
  country?: string | null;
  acquired_on?: string | null;
  closed_on?: string | null;
  value_minor?: MinorUnitsString | null;
  value_as_of?: string | null;
  value_basis?: string | null;
  hoa_amount_minor?: MinorUnitsString | null;
  hoa_cadence?: CadenceCode | string | null;
  property_tax_amount_minor?: MinorUnitsString | null;
  property_tax_cadence?: CadenceCode | string | null;
  linked_loan_id?: number | null;
  linked_loan_name?: string | null;
  linked_loan_balance_minor?: MinorUnitsString | null;
  linked_policy_id?: number | null;
  equity_minor?: MinorUnitsString | null;
  bucket: string;
  counts_toward_net_worth: boolean;
  business: boolean;
  notes?: string | null;
  version: number;
  owner_ids: number[];
  owner_names: string[];
  primary_owner_color?: string | null;
  is_joint: boolean;
}

export interface PropertyFooterDto {
  visible_value_total_minor: MinorUnitsString;
  visible_linked_loan_total_minor: MinorUnitsString;
  visible_equity_total_minor: MinorUnitsString;
  household_value_total_minor: MinorUnitsString;
  visible_excluded_count: number;
  household_excluded_count: number;
}

export interface PropertiesViewDto {
  rows: PropertyRowDto[];
  footer: PropertyFooterDto;
  snapshot?: SnapshotDto | null;
}

export interface CreatePropertyReq {
  nickname: string;
  kind: PropertyKind | string;
  street?: string | null;
  locality?: string | null;
  region?: string | null;
  postal_code?: string | null;
  country?: string | null;
  primary_owner_id: number;
  additional_owner_ids?: number[];
  acquired_on?: string | null;
  closed_on?: string | null;
  value_basis?: string | null;
  hoa_amount_minor?: MinorUnitsString | null;
  hoa_cadence?: string | null;
  property_tax_amount_minor?: MinorUnitsString | null;
  property_tax_cadence?: string | null;
  linked_loan_id?: number | null;
  linked_policy_id?: number | null;
  bucket?: string | null;
  counts_toward_net_worth?: boolean | null;
  business?: boolean | null;
  notes?: string | null;
}

export interface UpdatePropertyReq {
  id: number;
  expected_version: number;
  nickname: string;
  kind: PropertyKind | string;
  street?: string | null;
  locality?: string | null;
  region?: string | null;
  postal_code?: string | null;
  country?: string | null;
  primary_owner_id: number;
  additional_owner_ids?: number[];
  acquired_on?: string | null;
  closed_on?: string | null;
  value_basis?: string | null;
  hoa_amount_minor?: MinorUnitsString | null;
  hoa_cadence?: string | null;
  property_tax_amount_minor?: MinorUnitsString | null;
  property_tax_cadence?: string | null;
  linked_loan_id?: number | null;
  linked_policy_id?: number | null;
  bucket: string;
  counts_toward_net_worth: boolean;
  business: boolean;
  notes?: string | null;
}

export interface SavePropertyValueReq {
  property_id: number;
  expected_version: number;
  amount_minor?: MinorUnitsString | null;
  as_of: string;
}

export interface SavePropertyValueResponseDto {
  row: PropertyRowDto;
  footer: PropertyFooterDto;
  snapshot?: SnapshotDto | null;
}

export interface NetWorthFilterDto {
  ignored_person_ids?: number[];
  person_id?: number | null;
  include_entities?: boolean | null;
}

export interface LiveNetWorthDto {
  as_of: string;
  person_id?: number | null;
  include_entities: boolean;
  buckets: SnapshotBucketDto[];
  total_minor: MinorUnitsString;
  gaps: SnapshotGapDto[];
}

export interface NetWorthOverviewDto {
  live: LiveNetWorthDto;
  snapshots: SnapshotDto[];
  default_include_entities: boolean;
}

export interface PolicyVehicleFilterDto {
  person_id?: number | null;
  include_entities?: boolean | null;
}

export interface PolicyCoverageInputDto {
  name: string;
  limit_amount_minor?: MinorUnitsString | null;
  deductible_amount_minor?: MinorUnitsString | null;
  premium_allocation_minor?: MinorUnitsString | null;
  vehicle_id?: number | null;
}

export interface PolicyCoverageDto {
  id: number;
  policy_id: number;
  name: string;
  limit_amount_minor?: MinorUnitsString | null;
  deductible_amount_minor?: MinorUnitsString | null;
  premium_allocation_minor?: MinorUnitsString | null;
  vehicle_id?: number | null;
  vehicle_nickname?: string | null;
}

export interface PolicyBeneficiaryInputDto {
  person_id: number;
  percent_bps?: number | null;
}

export interface PolicyBeneficiaryDto {
  id: number;
  policy_id: number;
  person_id: number;
  person_name: string;
  percent_bps?: number | null;
}

export interface PolicyRowDto {
  id: number;
  policy_type: string;
  carrier_name: string;
  has_policy_number: boolean;
  policy_number?: string | null;
  last4?: string | null;
  term_start?: string | null;
  term_end?: string | null;
  renewal_date?: string | null;
  premium_amount_minor?: MinorUnitsString | null;
  premium_cadence?: CadenceCode | string | null;
  next_premium_on?: string | null;
  autopay: boolean;
  pay_from_account_id?: number | null;
  pay_from_account_name?: string | null;
  agent_name?: string | null;
  agent_email?: string | null;
  agent_phone?: string | null;
  agent_company?: string | null;
  login_id?: number | null;
  login_username?: string | null;
  login_url?: string | null;
  linked_property_id?: number | null;
  linked_property_nickname?: string | null;
  linked_vehicle_ids: number[];
  death_benefit_minor?: MinorUnitsString | null;
  cash_value_minor?: MinorUnitsString | null;
  cash_value_as_of?: string | null;
  cash_value_bucket: string;
  cash_value_counts_toward_net_worth: boolean;
  no_autopay_warning: boolean;
  business: boolean;
  notes?: string | null;
  version: number;
  owner_ids: number[];
  owner_names: string[];
  primary_owner_color?: string | null;
  is_joint: boolean;
  coverages: PolicyCoverageDto[];
  beneficiaries: PolicyBeneficiaryDto[];
}

export interface CreatePolicyReq {
  policy_type: string;
  carrier_name: string;
  policy_number?: string | null;
  last4?: string | null;
  primary_owner_id: number;
  additional_owner_ids?: number[];
  term_start?: string | null;
  term_end?: string | null;
  renewal_date?: string | null;
  premium_amount_minor?: MinorUnitsString | null;
  premium_cadence?: string | null;
  next_premium_on?: string | null;
  autopay?: boolean;
  pay_from_account_id?: number | null;
  agent_name?: string | null;
  agent_email?: string | null;
  agent_phone?: string | null;
  agent_company?: string | null;
  login_url?: string | null;
  login_username?: string | null;
  linked_property_id?: number | null;
  linked_vehicle_ids?: number[];
  death_benefit_minor?: MinorUnitsString | null;
  cash_value_bucket?: string | null;
  cash_value_counts_toward_net_worth?: boolean | null;
  no_autopay_warning?: boolean;
  business?: boolean | null;
  notes?: string | null;
}

export interface UpdatePolicyReq extends CreatePolicyReq {
  id: number;
  expected_version: number;
  clear_policy_number?: boolean;
  cash_value_bucket: string;
  cash_value_counts_toward_net_worth: boolean;
  business: boolean;
}

export interface SetPolicyCoveragesReq {
  policy_id: number;
  coverages: PolicyCoverageInputDto[];
}

export interface SetPolicyBeneficiariesReq {
  policy_id: number;
  beneficiaries: PolicyBeneficiaryInputDto[];
}

export interface SavePolicyCashValueReq {
  policy_id: number;
  expected_version: number;
  amount_minor?: MinorUnitsString | null;
  as_of: string;
}

export interface SavePolicyCashValueResponseDto {
  row: PolicyRowDto;
  snapshot?: SnapshotDto | null;
}

export interface VehicleWarrantyInputDto {
  name: string;
  end_date?: string | null;
  mileage_cap?: number | null;
  notes?: string | null;
}

export interface VehicleWarrantyDto {
  id: number;
  vehicle_id: number;
  name: string;
  end_date?: string | null;
  mileage_cap?: number | null;
  remaining_miles?: number | null;
  notes?: string | null;
}

export interface VehicleOdometerDto {
  id: number;
  vehicle_id: number;
  miles: number;
  as_of: string;
  recorded_at: number;
}

export interface VehicleRowDto {
  id: number;
  nickname: string;
  year?: number | null;
  make?: string | null;
  model?: string | null;
  has_vin: boolean;
  vin_last?: string | null;
  plate?: string | null;
  plate_region?: string | null;
  owner_person_id: number;
  owner_name: string;
  owner_color?: string | null;
  current_odometer_miles?: number | null;
  current_odometer_as_of?: string | null;
  value_minor?: MinorUnitsString | null;
  value_as_of?: string | null;
  bucket: string;
  counts_toward_net_worth: boolean;
  business: boolean;
  notes?: string | null;
  version: number;
  linked_policy_ids: number[];
  warranties: VehicleWarrantyDto[];
}

export interface CreateVehicleReq {
  nickname: string;
  year?: number | null;
  make?: string | null;
  model?: string | null;
  vin?: string | null;
  vin_last?: string | null;
  plate?: string | null;
  plate_region?: string | null;
  owner_person_id: number;
  bucket?: string | null;
  counts_toward_net_worth?: boolean | null;
  business?: boolean | null;
  notes?: string | null;
}

export interface UpdateVehicleReq extends CreateVehicleReq {
  id: number;
  expected_version: number;
  clear_vin?: boolean;
  bucket: string;
  counts_toward_net_worth: boolean;
  business: boolean;
}

export interface AddVehicleOdometerReq {
  vehicle_id: number;
  miles: number;
  as_of: string;
}

export interface SaveVehicleValueReq {
  vehicle_id: number;
  expected_version: number;
  amount_minor?: MinorUnitsString | null;
  as_of: string;
}

export interface SaveVehicleValueResponseDto {
  row: VehicleRowDto;
  snapshot?: SnapshotDto | null;
}

export interface SetVehicleWarrantiesReq {
  vehicle_id: number;
  warranties: VehicleWarrantyInputDto[];
}

export type SignupBonusStatus =
  | "unknown"
  | "in_progress"
  | "met"
  | "posted"
  | "expired"
  | "not_applicable";

export type AutopayKind = "minimum" | "statement" | "fixed" | "none";

export interface CardPriorProductInputDto {
  changed_on: string;
  prior_name: string;
}

export interface CardPriorProductDto {
  id: number;
  account_id: number;
  changed_on: string;
  prior_name: string;
}

export interface CardAuthorizedUserDto {
  id: number;
  account_id: number;
  person_id: number;
  person_name: string;
}

export interface CardRewardRuleInputDto {
  category: string;
  rate_bps: number;
  cap_amount_minor?: MinorUnitsString | null;
  ends_on?: string | null;
}

export interface CardRewardRuleDto {
  id: number;
  account_id: number;
  category: string;
  rate_bps: number;
  cap_amount_minor?: MinorUnitsString | null;
  ends_on?: string | null;
}

export interface CardRowDto {
  account: AccountRowDto;
  has_full_number: boolean;
  full_number?: string | null;
  has_expiration: boolean;
  has_cvv: boolean;
  has_pin: boolean;
  network?: string | null;
  product?: string | null;
  annual_fee_due_on?: string | null;
  promo_apr_ends_on?: string | null;
  payoff_payment_amount_minor?: MinorUnitsString | null;
  payoff_cadence?: CadenceCode | string | null;
  payoff_target_date?: string | null;
  signup_bonus_status: SignupBonusStatus | string;
  signup_bonus_spend_required_minor?: MinorUnitsString | null;
  signup_bonus_spend_so_far_minor?: MinorUnitsString | null;
  signup_bonus_deadline?: string | null;
  signup_bonus_reward_text?: string | null;
  signup_bonus_urgent: boolean;
  signup_bonus_days_left?: number | null;
  autopay_kind?: AutopayKind | string | null;
  autopay_day?: number | null;
  pay_from_account_id?: number | null;
  pay_from_account_name?: string | null;
  debit_draws_from_account_id?: number | null;
  debit_draws_from_account_name?: string | null;
  prior_products: CardPriorProductDto[];
  authorized_users: CardAuthorizedUserDto[];
  reward_rules: CardRewardRuleDto[];
  loyalty_program_id?: number | null;
  loyalty_program_name?: string | null;
  loyalty_program_unit?: string | null;
  loyalty_points_balance?: MinorUnitsString | null;
  loyalty_program_version?: number | null;
}

export interface CardsViewDto {
  rows: CardRowDto[];
  footer: FooterDto;
  snapshot?: SnapshotDto | null;
}

export interface SetCardExtrasReq {
  account_id: number;
  full_number?: string | null;
  clear_full_number?: boolean;
  expiration?: string | null;
  clear_expiration?: boolean;
  cvv?: string | null;
  clear_cvv?: boolean;
  pin?: string | null;
  clear_pin?: boolean;
  last4?: string | null;
  network?: string | null;
  product?: string | null;
  annual_fee_due_on?: string | null;
  promo_apr_ends_on?: string | null;
  payoff_payment_amount_minor?: MinorUnitsString | null;
  payoff_cadence?: string | null;
  payoff_target_date?: string | null;
  signup_bonus_status: SignupBonusStatus | string;
  signup_bonus_spend_required_minor?: MinorUnitsString | null;
  signup_bonus_spend_so_far_minor?: MinorUnitsString | null;
  signup_bonus_deadline?: string | null;
  signup_bonus_reward_text?: string | null;
  autopay_kind?: string | null;
  autopay_day?: number | null;
  pay_from_account_id?: number | null;
  debit_draws_from_account_id?: number | null;
}

export interface SetCardPriorProductsReq {
  account_id: number;
  items: CardPriorProductInputDto[];
}

export interface SetCardAuthorizedUsersReq {
  account_id: number;
  person_ids: number[];
}

export interface SetCardRewardRulesReq {
  account_id: number;
  rules: CardRewardRuleInputDto[];
}

export interface CashAccountRowDto {
  account: AccountRowDto;
  apy_bps?: number | null;
  has_account_number: boolean;
  account_number?: string | null;
  has_member_number: boolean;
  routing_number?: string | null;
  min_balance_waive_fee_minor?: MinorUnitsString | null;
  monthly_fee_minor?: MinorUnitsString | null;
  fee_waived_when?: string | null;
  direct_deposit_req?: string | null;
  overdraft_limit_minor?: MinorUnitsString | null;
  promo_text?: string | null;
  promo_ends_on?: string | null;
  atm_rebate?: string | null;
}

export interface CashAccountsViewDto {
  rows: CashAccountRowDto[];
  footer: FooterDto;
  snapshot?: SnapshotDto | null;
}

export interface SetCashAccountExtrasReq {
  account_id: number;
  apy_bps?: number | null;
  account_number?: string | null;
  clear_account_number?: boolean;
  last4?: string | null;
  routing_number?: string | null;
  member_number?: string | null;
  clear_member_number?: boolean;
  min_balance_waive_fee_minor?: MinorUnitsString | null;
  monthly_fee_minor?: MinorUnitsString | null;
  fee_waived_when?: string | null;
  direct_deposit_req?: string | null;
  overdraft_limit_minor?: MinorUnitsString | null;
  promo_text?: string | null;
  promo_ends_on?: string | null;
  atm_rebate?: string | null;
}

export type BudgetAmountKind = "fixed" | "average" | "estimate";

export type BudgetCadence =
  | "weekly"
  | "biweekly"
  | "semimonthly"
  | "monthly"
  | "quarterly"
  | "yearly"
  | "annual"
  | "times_per_year";

export type BudgetDueRuleKind = "day_of_month" | "date" | "prepaid_through";

export type BudgetTag = "debt_paydown" | "transfer";

export type BudgetLinkKind =
  | "loan"
  | "policy"
  | "property_hoa"
  | "property_tax"
  | "service"
  | "tax_year"
  | "card_payoff"
  | "retirement_education";

export type PayBasis = "gross" | "net";

export type PayrollSplitKind = "percent" | "fixed" | "remainder";

export interface ServiceDto {
  id: number;
  name: string;
  provider_name: string;
  institution_id?: number | null;
  has_account_number: boolean;
  account_number?: string | null;
  last4?: string | null;
  login_id?: number | null;
  login_username?: string | null;
  login_url?: string | null;
  service_address?: string | null;
  property_id?: number | null;
  property_nickname?: string | null;
  started_on?: string | null;
  rate_text?: string | null;
  rate_detail?: string | null;
  rate_numeric_bps?: number | null;
  rate_lock_ends_on?: string | null;
  autopay: boolean;
  pay_from_account_id?: number | null;
  pay_from_account_name?: string | null;
  autopay_day?: number | null;
  prepaid_through?: string | null;
  url?: string | null;
  notes?: string | null;
  version: number;
}

export interface CreateServiceReq {
  name: string;
  provider_name: string;
  account_number?: string | null;
  last4?: string | null;
  login_url?: string | null;
  login_username?: string | null;
  service_address?: string | null;
  property_id?: number | null;
  started_on?: string | null;
  rate_text?: string | null;
  rate_detail?: string | null;
  rate_numeric_bps?: number | null;
  rate_lock_ends_on?: string | null;
  autopay?: boolean;
  pay_from_account_id?: number | null;
  autopay_day?: number | null;
  prepaid_through?: string | null;
  url?: string | null;
  notes?: string | null;
}

export interface UpdateServiceReq extends CreateServiceReq {
  id: number;
  expected_version: number;
  clear_account_number?: boolean;
}

export interface BudgetLineDto {
  id: number;
  name: string;
  amount_minor: MinorUnitsString;
  amount_kind: BudgetAmountKind | string;
  cadence: BudgetCadence | string;
  times_per_year?: number | null;
  monthly_share_minor: MinorUnitsString;
  effective_monthly_minor: MinorUnitsString;
  due_rule_kind?: BudgetDueRuleKind | string | null;
  due_day?: number | null;
  due_date?: string | null;
  pay_from_account_id?: number | null;
  pay_from_account_name?: string | null;
  autopay: boolean;
  url?: string | null;
  category: string;
  tag?: BudgetTag | string | null;
  included: boolean;
  prepaid_through?: string | null;
  effective_prepaid_through?: string | null;
  prepaid_skips_this_month: boolean;
  link_kind?: BudgetLinkKind | string | null;
  linked_account_id?: number | null;
  linked_property_id?: number | null;
  linked_service_id?: number | null;
  linked_policy_ids: number[];
  linked_tax_year?: number | null;
  source_label?: string | null;
  source_amount_minor?: MinorUnitsString | null;
  source_cadence?: string | null;
  source_monthly_minor?: MinorUnitsString | null;
  source_differs: boolean;
  payoff_target_date?: string | null;
  linked_service_started_on?: string | null;
  linked_service_rate_text?: string | null;
  linked_service_rate_lock_ends_on?: string | null;
  tax_remaining_due_minor?: MinorUnitsString | null;
  tax_months_left?: number | null;
  notes?: string | null;
  version: number;
}

export interface CreateBudgetLineReq {
  name: string;
  amount_minor: MinorUnitsString;
  amount_kind: BudgetAmountKind | string;
  cadence: BudgetCadence | string;
  times_per_year?: number | null;
  due_rule_kind?: BudgetDueRuleKind | string | null;
  due_day?: number | null;
  due_date?: string | null;
  pay_from_account_id?: number | null;
  autopay?: boolean;
  url?: string | null;
  category: string;
  tag?: BudgetTag | string | null;
  included?: boolean;
  prepaid_through?: string | null;
  link_kind?: BudgetLinkKind | string | null;
  linked_account_id?: number | null;
  linked_property_id?: number | null;
  linked_service_id?: number | null;
  linked_policy_ids?: number[];
  linked_tax_year?: number | null;
  notes?: string | null;
}

export interface UpdateBudgetLineReq extends CreateBudgetLineReq {
  id: number;
  expected_version: number;
  included: boolean;
}

export interface CopyBudgetLineSourceReq {
  id: number;
  expected_version: number;
}

export interface PayrollSplitInputDto {
  account_id: number;
  split_kind: PayrollSplitKind | string;
  amount_or_bps?: MinorUnitsString | null;
}

export interface PayrollSplitDto {
  id: number;
  employment_id: number;
  position: number;
  account_id: number;
  account_name: string;
  split_kind: PayrollSplitKind | string;
  amount_or_bps?: MinorUnitsString | null;
}

export interface SetPayrollSplitsReq {
  employment_id: number;
  splits: PayrollSplitInputDto[];
}

export interface EmploymentDto {
  id: number;
  person_id: number;
  person_name: string;
  employer_name: string;
  job_title?: string | null;
  hired_on: string;
  ended_on?: string | null;
  work_phone?: string | null;
  work_address?: string | null;
  pay_amount_minor: MinorUnitsString;
  pay_cadence: BudgetCadence | string;
  pay_times_per_year?: number | null;
  pay_basis: PayBasis | string;
  included: boolean;
  monthly_share_minor: MinorUnitsString;
  counts_this_month: boolean;
  effective_monthly_minor: MinorUnitsString;
  payroll_url?: string | null;
  retirement_plan_url?: string | null;
  employee_deferral_bps?: number | null;
  retirement_account_id?: number | null;
  retirement_account_name?: string | null;
  match_description?: string | null;
  match_percent_bps?: number | null;
  annual_match_cap_minor?: MinorUnitsString | null;
  notes?: string | null;
  version: number;
  splits: PayrollSplitDto[];
}

export interface CreateEmploymentReq {
  person_id: number;
  employer_name: string;
  job_title?: string | null;
  hired_on: string;
  ended_on?: string | null;
  work_phone?: string | null;
  work_address?: string | null;
  pay_amount_minor: MinorUnitsString;
  pay_cadence: BudgetCadence | string;
  pay_times_per_year?: number | null;
  pay_basis: PayBasis | string;
  included?: boolean;
  payroll_url?: string | null;
  retirement_plan_url?: string | null;
  employee_deferral_bps?: number | null;
  retirement_account_id?: number | null;
  match_description?: string | null;
  match_percent_bps?: number | null;
  annual_match_cap_minor?: MinorUnitsString | null;
  notes?: string | null;
}

export interface UpdateEmploymentReq extends CreateEmploymentReq {
  id: number;
  expected_version: number;
  included: boolean;
}

export interface IncomeLineDto {
  id: number;
  name: string;
  person_id?: number | null;
  person_name?: string | null;
  amount_minor: MinorUnitsString;
  cadence: BudgetCadence | string;
  times_per_year?: number | null;
  included: boolean;
  monthly_share_minor: MinorUnitsString;
  effective_monthly_minor: MinorUnitsString;
  notes?: string | null;
  version: number;
}

export interface CreateIncomeLineReq {
  name: string;
  person_id?: number | null;
  amount_minor: MinorUnitsString;
  cadence: BudgetCadence | string;
  times_per_year?: number | null;
  included?: boolean;
  notes?: string | null;
}

export interface UpdateIncomeLineReq extends CreateIncomeLineReq {
  id: number;
  expected_version: number;
  included: boolean;
}

export interface HousingFactDto {
  property_id: number;
  nickname: string;
  kind: string;
  hoa_amount_minor?: MinorUnitsString | null;
  hoa_cadence?: string | null;
  hoa_monthly_minor?: MinorUnitsString | null;
  property_tax_amount_minor?: MinorUnitsString | null;
  property_tax_cadence?: string | null;
  property_tax_monthly_minor?: MinorUnitsString | null;
  home_policy_id?: number | null;
  home_policy_carrier?: string | null;
  home_policy_premium_minor?: MinorUnitsString | null;
  home_policy_cadence?: string | null;
  home_policy_monthly_minor?: MinorUnitsString | null;
}

export interface BudgetContributionFactDto {
  account_id: number;
  account_name: string;
  account_kind: string;
  subtype?: string | null;
  primary_owner_id?: number | null;
  primary_owner_name?: string | null;
  planned_monthly_minor: MinorUnitsString;
  ytd_employee_minor?: MinorUnitsString | null;
  annual_limit_minor?: MinorUnitsString | null;
  shared_remaining_room_minor?: MinorUnitsString | null;
  over_limit: boolean;
}

export interface BudgetLinkDto {
  source_kind: string;
  source_id: number;
  label: string;
  url: string;
}

export interface BudgetViewDto {
  year: number;
  month: number;
  month_start: string;
  month_end: string;
  income_monthly_minor: MinorUnitsString;
  bills_monthly_minor: MinorUnitsString;
  after_bills_monthly_minor: MinorUnitsString;
  spending_monthly_minor: MinorUnitsString;
  after_spending_monthly_minor: MinorUnitsString;
  annualized_income_minor: MinorUnitsString;
  annualized_bills_minor: MinorUnitsString;
  annualized_after_bills_minor: MinorUnitsString;
  annualized_spending_minor: MinorUnitsString;
  stated_annual_after_tax_income_minor?: MinorUnitsString | null;
  budget_settings_version: number;
  lines: BudgetLineDto[];
  employments: EmploymentDto[];
  income_lines: IncomeLineDto[];
  housing_facts: HousingFactDto[];
  services: ServiceDto[];
  contribution_facts: BudgetContributionFactDto[];
  links: BudgetLinkDto[];
}

export interface SetStatedAnnualIncomeReq {
  amount_minor?: MinorUnitsString | null;
  expected_version: number;
}

export interface StatedAnnualIncomeDto {
  amount_minor?: MinorUnitsString | null;
  version: number;
}

export type ContributionSource = "employee" | "employer" | "rollover";

export interface ContributionLimitDto {
  id: number;
  person_id: number;
  person_name: string;
  subtype_id: number;
  account_kind: string;
  subtype_code: string;
  subtype_label: string;
  tax_year: number;
  limit_amount_minor: MinorUnitsString;
  note?: string | null;
  seeded: boolean;
  version: number;
}

export interface UpsertContributionLimitReq {
  person_id: number;
  subtype_id: number;
  tax_year: number;
  limit_amount_minor: MinorUnitsString;
  note?: string | null;
}

export interface ContributionEntryDto {
  id: number;
  account_id: number;
  account_name: string;
  account_kind: string;
  subtype_id?: number | null;
  subtype_label?: string | null;
  primary_owner_id?: number | null;
  primary_owner_name?: string | null;
  contributed_on: string;
  tax_year: number;
  amount_minor: MinorUnitsString;
  source: ContributionSource | string;
  notes?: string | null;
  over_limit: boolean;
  shared_remaining_room_minor?: MinorUnitsString | null;
  version: number;
}

export interface AddContributionEntryReq {
  account_id: number;
  contributed_on: string;
  tax_year: number;
  amount_minor: MinorUnitsString;
  source: ContributionSource | string;
  notes?: string | null;
}

export interface UpdateContributionEntryReq extends AddContributionEntryReq {
  id: number;
  expected_version: number;
}

export interface ContributionAccountSummaryDto {
  account_id: number;
  account_name: string;
  ytd_employee_minor: MinorUnitsString;
  ytd_employer_minor: MinorUnitsString;
  ytd_rollover_minor: MinorUnitsString;
}

export interface ContributionRoomDto {
  person_id: number;
  person_name: string;
  subtype_id: number;
  account_kind: string;
  subtype_code: string;
  subtype_label: string;
  tax_year: number;
  limit_id?: number | null;
  limit_amount_minor?: MinorUnitsString | null;
  limit_note?: string | null;
  limit_seeded: boolean;
  employee_used_minor: MinorUnitsString;
  employer_total_minor: MinorUnitsString;
  rollover_total_minor: MinorUnitsString;
  remaining_room_minor?: MinorUnitsString | null;
  percent_used_bps?: number | null;
  at_90_percent: boolean;
  at_100_percent: boolean;
  over_limit: boolean;
  accounts: ContributionAccountSummaryDto[];
}

export interface ContributionsOverviewDto {
  tax_year: number;
  starter_notice_visible: boolean;
  rooms: ContributionRoomDto[];
  limits: ContributionLimitDto[];
  entries: ContributionEntryDto[];
}

export interface SeedStarterLimitsDto {
  tax_year: number;
  inserted_count: number;
}

export interface TaxInstallmentDto {
  id: number;
  tax_year_id: number;
  period_label: string;
  due_date: string;
  amount_due_minor?: MinorUnitsString | null;
  linked_net_minor: MinorUnitsString;
  unlinked_applied_minor: MinorUnitsString;
  allocated_net_minor: MinorUnitsString;
  remainder_minor?: MinorUnitsString | null;
  settled: boolean;
  notes?: string | null;
  version: number;
}

export interface TaxPaymentDto {
  id: number;
  tax_year_id: number;
  installment_id?: number | null;
  installment_label?: string | null;
  paid_on: string;
  amount_minor: MinorUnitsString;
  processor_fee_minor: MinorUnitsString;
  net_minor: MinorUnitsString;
  total_charged_minor: MinorUnitsString;
  method_account_id?: number | null;
  method_account_name?: string | null;
  processor_name?: string | null;
  site_url?: string | null;
  has_confirmation_number: boolean;
  has_eft_number: boolean;
  notes?: string | null;
  version: number;
}

export interface PinnedLinkDto {
  id: number;
  label: string;
  url: string;
  tax_year_id?: number | null;
  person_id?: number | null;
  person_name?: string | null;
  notes?: string | null;
  version: number;
}

export interface TaxYearDto {
  id: number;
  year: number;
  person_id?: number | null;
  person_name?: string | null;
  label?: string | null;
  notes?: string | null;
  version: number;
  known_due_minor: MinorUnitsString;
  total_due_minor?: MinorUnitsString | null;
  has_unknown_installments: boolean;
  total_gross_paid_minor: MinorUnitsString;
  total_fees_minor: MinorUnitsString;
  total_net_paid_minor: MinorUnitsString;
  remaining_due_minor?: MinorUnitsString | null;
  year_credit_minor: MinorUnitsString;
  months_left: number;
  installments: TaxInstallmentDto[];
  payments: TaxPaymentDto[];
  pinned_links: PinnedLinkDto[];
}

export interface CreateTaxYearReq {
  year: number;
  person_id?: number | null;
  label?: string | null;
  seed_us_quarterly?: boolean;
  notes?: string | null;
}

export interface AddTaxInstallmentReq {
  tax_year_id: number;
  period_label: string;
  due_date: string;
  amount_due_minor?: MinorUnitsString | null;
  notes?: string | null;
}

export interface UpdateTaxInstallmentReq {
  id: number;
  expected_version: number;
  period_label: string;
  due_date: string;
  amount_due_minor?: MinorUnitsString | null;
  notes?: string | null;
}

export interface AddTaxPaymentReq {
  tax_year_id: number;
  installment_id?: number | null;
  paid_on: string;
  amount_minor: MinorUnitsString;
  processor_fee_minor?: MinorUnitsString | null;
  method_account_id?: number | null;
  processor_name?: string | null;
  site_url?: string | null;
  confirmation_number?: string | null;
  eft_number?: string | null;
  notes?: string | null;
}

export interface UpdateTaxPaymentReq {
  id: number;
  expected_version: number;
  installment_id?: number | null;
  paid_on: string;
  amount_minor: MinorUnitsString;
  processor_fee_minor?: MinorUnitsString | null;
  method_account_id?: number | null;
  processor_name?: string | null;
  site_url?: string | null;
  confirmation_number?: string | null;
  clear_confirmation_number?: boolean;
  eft_number?: string | null;
  clear_eft_number?: boolean;
  notes?: string | null;
}

export interface CreatePinnedLinkReq {
  label: string;
  url: string;
  tax_year_id?: number | null;
  person_id?: number | null;
  notes?: string | null;
}

export interface UpdatePinnedLinkReq {
  id: number;
  expected_version: number;
  label: string;
  url: string;
  tax_year_id?: number | null;
  person_id?: number | null;
  notes?: string | null;
}

export type LoyaltyProgramKind = "card_program" | "airline" | "hotel" | "other";

export type LoyaltyActivityKind =
  | "earn"
  | "redeem"
  | "transfer_in"
  | "transfer_out"
  | "expire"
  | "adjust";

export interface OwnerSummaryDto {
  person_id: number;
  preferred_name: string;
  color?: string | null;
  position: number;
  share_weight: number;
}

export interface LinkedAccountSummaryDto {
  account_id: number;
  account_name: string;
  account_kind: string;
}

export interface LoyaltyProgramDto {
  id: number;
  name: string;
  kind: LoyaltyProgramKind | string;
  unit: string;
  balance?: MinorUnitsString | null;
  balance_as_of?: string | null;
  last_checked?: string | null;
  staleness: StalenessCode | string;
  expiration_policy?: string | null;
  next_expiration_on?: string | null;
  next_expiration_amount?: MinorUnitsString | null;
  login_id?: number | null;
  login_username?: string | null;
  login_url?: string | null;
  notes?: string | null;
  version: number;
  owner_ids: number[];
  owners: OwnerSummaryDto[];
  is_joint: boolean;
  linked_accounts: LinkedAccountSummaryDto[];
}

export interface LoyaltyActivityDto {
  id: number;
  program_id: number;
  program_name: string;
  activity_on: string;
  kind: LoyaltyActivityKind | string;
  delta_points: MinorUnitsString;
  counterparty_program_id?: number | null;
  counterparty_program_name?: string | null;
  notes?: string | null;
}

export interface CreateLoyaltyProgramReq {
  name: string;
  kind: LoyaltyProgramKind | string;
  unit: string;
  primary_owner_id: number;
  additional_owner_ids?: number[];
  linked_account_ids?: number[];
  expiration_policy?: string | null;
  next_expiration_on?: string | null;
  next_expiration_amount?: MinorUnitsString | null;
  login_url?: string | null;
  login_username?: string | null;
  notes?: string | null;
}

export interface UpdateLoyaltyProgramReq extends CreateLoyaltyProgramReq {
  id: number;
  expected_version: number;
}

export interface SaveLoyaltyBalanceReq {
  program_id: number;
  expected_version: number;
  balance?: MinorUnitsString | null;
  as_of?: string | null;
}

export interface RecordLoyaltyActivityReq {
  program_id: number;
  expected_version: number;
  activity_on: string;
  kind: "earn" | "redeem" | "expire" | "adjust" | string;
  delta_points: MinorUnitsString;
  notes?: string | null;
}

export interface TransferLoyaltyPointsReq {
  from_program_id: number;
  to_program_id: number;
  activity_on: string;
  from_points: MinorUnitsString;
  to_points: MinorUnitsString;
  expected_from_version: number;
  expected_to_version: number;
  notes?: string | null;
}

export interface LoyaltyTransferResultDto {
  from_program: LoyaltyProgramDto;
  to_program: LoyaltyProgramDto;
}

export interface IdentityDocumentDto {
  id: number;
  person_id: number;
  person_name: string;
  doc_type: string;
  issuing_region?: string | null;
  has_document_number: boolean;
  document_number?: string | null;
  last4?: string | null;
  license_class?: string | null;
  endorsements?: string | null;
  restrictions?: string | null;
  issued_on?: string | null;
  expires_on?: string | null;
  days_until_expiry?: number | null;
  name_on_document?: string | null;
  notes?: string | null;
  version: number;
}

export interface CreateIdentityDocumentReq {
  person_id: number;
  doc_type: string;
  issuing_region?: string | null;
  document_number?: string | null;
  last4?: string | null;
  license_class?: string | null;
  endorsements?: string | null;
  restrictions?: string | null;
  issued_on?: string | null;
  expires_on?: string | null;
  name_on_document?: string | null;
  notes?: string | null;
}

export interface UpdateIdentityDocumentReq extends CreateIdentityDocumentReq {
  id: number;
  expected_version: number;
  clear_document_number?: boolean;
}

export interface CreditScoreDto {
  id: number;
  person_id: number;
  person_name: string;
  bureau: string;
  score: number;
  recorded_on: string;
  notes?: string | null;
  version: number;
}

export interface AddCreditScoreReq {
  person_id: number;
  bureau: string;
  score: number;
  recorded_on: string;
  notes?: string | null;
}

export interface UpdateCreditScoreReq extends AddCreditScoreReq {
  id: number;
  expected_version: number;
}

export type AgendaKind =
  | "document_expiration"
  | "policy_renewal"
  | "warranty_date"
  | "warranty_mileage"
  | "promo_rate_end"
  | "signup_bonus_deadline"
  | "annual_fee_due"
  | "tax_installment_due"
  | "rate_lock_end"
  | "manual_premium_due"
  | "contribution_room_90"
  | "contribution_room_100";

export interface AgendaSettingsDto {
  document_expiry_days: number;
  policy_renewal_days: number;
  warranty_days: number;
  warranty_miles: number;
  promo_rate_days: number;
  signup_bonus_days: number;
  annual_fee_days: number;
  tax_installment_days: number;
  rate_lock_days: number;
  manual_premium_days: number;
  notifications_enabled: boolean;
  version: number;
}

export interface UpdateAgendaSettingsReq {
  expected_version: number;
  document_expiry_days: number;
  policy_renewal_days: number;
  warranty_days: number;
  warranty_miles: number;
  promo_rate_days: number;
  signup_bonus_days: number;
  annual_fee_days: number;
  tax_installment_days: number;
  rate_lock_days: number;
  manual_premium_days: number;
  notifications_enabled: boolean;
}

export interface AgendaItemDto {
  item_key: string;
  kind: AgendaKind | string;
  title: string;
  subtitle?: string | null;
  source_table: string;
  source_id: number;
  person_id?: number | null;
  person_name?: string | null;
  owner_ids: number[];
  due_on?: string | null;
  days_remaining?: number | null;
  remaining_miles?: number | null;
  mileage_cap?: number | null;
  current_odometer_miles?: number | null;
  percent_used_bps?: number | null;
  amount_minor?: MinorUnitsString | null;
  currency?: string | null;
  overdue: boolean;
}

export interface AgendaViewDto {
  as_of: string;
  settings: AgendaSettingsDto;
  items: AgendaItemDto[];
}

export interface NotificationSyncDto {
  notifications_enabled: boolean;
  evaluated_count: number;
  dispatched_count: number;
  dispatched_keys: string[];
}

export type CustomColumnType = "text" | "money" | "date" | "url" | "boolean";

export interface CustomColumnDefDto {
  id: number;
  register: string;
  name: string;
  col_type: CustomColumnType | string;
  sort_order: number;
  version: number;
}

export interface CreateCustomColumnDefReq {
  register: string;
  name: string;
  col_type: CustomColumnType | string;
  sort_order?: number;
}

export interface UpdateCustomColumnDefReq {
  id: number;
  expected_version: number;
  name: string;
  sort_order?: number;
}

export interface CustomColumnValueDto {
  id: number;
  column_def_id: number;
  record_id: number;
  value_text?: string | null;
  version: number;
}

export interface SetCustomColumnValueReq {
  column_def_id: number;
  record_id: number;
  value_text?: string | null;
  expected_version?: number | null;
}

export interface AttachmentMetaDto {
  id: number;
  record_table: string;
  record_id: number;
  filename: string;
  mime_type: string;
  byte_len: number;
  created_at: number;
  notes?: string | null;
  version: number;
}

export interface AddAttachmentReq {
  record_table: string;
  record_id: number;
  filename: string;
  mime_type: string;
  bytes_base64: string;
  notes?: string | null;
}

export interface AttachmentPayloadDto {
  meta: AttachmentMetaDto;
  bytes_base64: string;
}

export interface AboutInfoDto {
  product_name: string;
  technical_id: string;
  pronunciation: string;
  origin: string;
  license: string;
  version: string;
  schema_version: number;
}

export interface McpInfoDto {
  protocol_version: string;
  tool_count: number;
  resource_count: number;
  resource_template_count: number;
  prompt_count: number;
  remote_mcp_path: string;
  oauth_discovery_path: string;
  default_scopes: string[];
  opt_in_scopes: string[];
  stdio_command: string;
  hosted_url?: string | null;
  remote_mcp_url?: string | null;
}

export interface AccountOwnerInputDto {
  person_id: number;
  share_weight?: number;
}

export interface UpdateAccountPatch {
  login_url?: string | null;
  login_username?: string | null;
  expected_version: number;
  name?: string;
  kind?: AccountKind | string;
  subtype?: string | null;
  institution_id?: number | null;
  login_id?: number | null;
  currency?: string;
  opened_on?: string | null;
  closed_on?: string | null;
  counts_toward_net_worth?: boolean;
  bucket?: BucketCode | string;
  business?: boolean;
  notes?: string | null;
  last4?: string | null;
  account_number?: string | null;
  due_day?: number | null;
  statement_close_day?: number | null;
  credit_limit_minor?: MinorUnitsString | null;
  pending_amount_minor?: MinorUnitsString | null;
  annual_fee_minor?: MinorUnitsString | null;
  autopay_kind?: string | null;
  pay_from_account_id?: number | null;
  owners?: AccountOwnerInputDto[];
}

export interface PersonDetailDto {
  id: number;
  legal_name: string;
  preferred_name: string;
  kind: PersonKind | string;
  color?: string | null;
  relationship?: string | null;
  has_dob: boolean;
  phone?: string | null;
  email?: string | null;
  address?: string | null;
  has_tax_id: boolean;
  tax_id_kind?: string | null;
  archived: boolean;
}

export interface UpdatePersonPatch {
  legal_name?: string;
  preferred_name?: string;
  kind?: PersonKind | string;
  color?: string | null;
  relationship?: string | null;
  dob?: string | null;
  phone?: string | null;
  email?: string | null;
  address?: string | null;
  tax_id?: string | null;
  tax_id_kind?: string | null;
  archived?: boolean;
}

export type SignupBonusOfferStatus =
  | "active"
  | "met"
  | "posted"
  | "expired"
  | "cancelled";

export type SignupBonusRewardKind = "cash" | "points" | "other";

export type SignupBonusRequirementKind =
  | "spend"
  | "debit_transactions"
  | "direct_deposit"
  | "deposit_amount"
  | "hold_balance"
  | "bill_pay"
  | "trades"
  | "custom";

export interface SignupBonusRequirementViewDto {
  id: number;
  bonus_id: number;
  sort_order: number;
  kind: SignupBonusRequirementKind | string;
  label?: string | null;
  target_amount_minor?: MinorUnitsString | null;
  current_amount_minor: MinorUnitsString;
  currency_code?: string | null;
  target_count?: number | null;
  current_count: number;
  unit_label?: string | null;
  window_days?: number | null;
  deadline_on?: string | null;
  effective_deadline_on?: string | null;
  days_remaining?: number | null;
  progress_bps: number;
  completed: boolean;
  satisfied: boolean;
  notes?: string | null;
}

export interface SignupBonusViewDto {
  id: number;
  account_id: number;
  account_name: string;
  account_kind: AccountKind | string;
  account_currency: string;
  title: string;
  status: SignupBonusOfferStatus | string;
  started_on: string;
  window_days?: number | null;
  deadline_on?: string | null;
  effective_deadline_on?: string | null;
  days_remaining?: number | null;
  reward_kind: SignupBonusRewardKind | string;
  reward_cash_minor?: MinorUnitsString | null;
  reward_currency?: string | null;
  reward_points?: MinorUnitsString | null;
  reward_unit?: string | null;
  reward_text?: string | null;
  received_on?: string | null;
  notes?: string | null;
  version: number;
  requirements: SignupBonusRequirementViewDto[];
  all_requirements_met: boolean;
  earliest_open_deadline?: string | null;
}

export interface NewSignupBonusRequirementInput {
  sort_order?: number | null;
  kind: SignupBonusRequirementKind | string;
  label?: string | null;
  target_amount_minor?: MinorUnitsString | null;
  current_amount_minor?: MinorUnitsString | null;
  currency_code?: string | null;
  target_count?: number | null;
  current_count?: number | null;
  unit_label?: string | null;
  window_days?: number | null;
  deadline_on?: string | null;
  completed?: boolean | null;
  notes?: string | null;
}

export interface NewSignupBonusInput {
  account_id: number;
  title: string;
  status?: SignupBonusOfferStatus | string | null;
  started_on: string;
  window_days?: number | null;
  deadline_on?: string | null;
  reward_kind: SignupBonusRewardKind | string;
  reward_cash_minor?: MinorUnitsString | null;
  reward_currency?: string | null;
  reward_points?: MinorUnitsString | null;
  reward_unit?: string | null;
  reward_text?: string | null;
  received_on?: string | null;
  notes?: string | null;
  requirements: NewSignupBonusRequirementInput[];
}

export interface UpdateSignupBonusPatch {
  expected_version?: number;
  account_id?: number;
  title?: string;
  status?: SignupBonusOfferStatus | string;
  started_on?: string;
  window_days?: number | null;
  deadline_on?: string | null;
  reward_kind?: SignupBonusRewardKind | string;
  reward_cash_minor?: MinorUnitsString | null;
  reward_currency?: string | null;
  reward_points?: MinorUnitsString | null;
  reward_unit?: string | null;
  reward_text?: string | null;
  received_on?: string | null;
  notes?: string | null;
}

export interface UpsertSignupBonusRequirementInput {
  id?: number | null;
  sort_order?: number | null;
  kind: SignupBonusRequirementKind | string;
  label?: string | null;
  target_amount_minor?: MinorUnitsString | null;
  current_amount_minor?: MinorUnitsString | null;
  currency_code?: string | null;
  target_count?: number | null;
  current_count?: number | null;
  unit_label?: string | null;
  window_days?: number | null;
  deadline_on?: string | null;
  completed?: boolean | null;
  notes?: string | null;
}

export type EducationCourseStatus = "planned" | "in_progress" | "completed" | "dropped";

export type EducationFundingKind =
  | "scholarship"
  | "grant"
  | "withdrawal_529"
  | "out_of_pocket"
  | "tuition";

export interface EducationProfileDto {
  id: number;
  person_id: number;
  person_name: string;
  school_name: string;
  student_id?: string | null;
  current_grade?: string | null;
  portal_url?: string | null;
  portal_username?: string | null;
  has_portal_password: boolean;
  grade_schedule_notes?: string | null;
  notes?: string | null;
  version: number;
}

export interface NewEducationProfileInput {
  person_id: number;
  school_name: string;
  student_id?: string | null;
  current_grade?: string | null;
  portal_url?: string | null;
  portal_username?: string | null;
  portal_password?: string | null;
  grade_schedule_notes?: string | null;
  notes?: string | null;
}

export interface UpdateEducationProfilePatch {
  expected_version?: number;
  person_id?: number;
  school_name?: string;
  student_id?: string | null;
  current_grade?: string | null;
  portal_url?: string | null;
  portal_username?: string | null;
  portal_password?: string | null;
  grade_schedule_notes?: string | null;
  notes?: string | null;
}

export interface EducationCourseDto {
  id: number;
  person_id: number;
  person_name: string;
  profile_id?: number | null;
  school_name?: string | null;
  grade_or_term?: string | null;
  subject?: string | null;
  course_name: string;
  status: EducationCourseStatus | string;
  estimated_completion_on?: string | null;
  completed_on?: string | null;
  credits_bps?: number | null;
  grade_mark?: string | null;
  notes?: string | null;
  version: number;
}

export interface NewEducationCourseInput {
  person_id: number;
  profile_id?: number | null;
  grade_or_term?: string | null;
  subject?: string | null;
  course_name: string;
  status?: EducationCourseStatus | string | null;
  estimated_completion_on?: string | null;
  completed_on?: string | null;
  credits_bps?: number | null;
  grade_mark?: string | null;
  notes?: string | null;
}

export interface UpdateEducationCoursePatch {
  expected_version?: number;
  person_id?: number;
  profile_id?: number | null;
  grade_or_term?: string | null;
  subject?: string | null;
  course_name?: string;
  status?: EducationCourseStatus | string;
  estimated_completion_on?: string | null;
  completed_on?: string | null;
  credits_bps?: number | null;
  grade_mark?: string | null;
  notes?: string | null;
}

export interface EducationFundingDto {
  id: number;
  person_id: number;
  person_name: string;
  recorded_on: string;
  academic_term?: string | null;
  kind: EducationFundingKind | string;
  title: string;
  source_or_institution?: string | null;
  from_account_id?: number | null;
  from_account_name?: string | null;
  amount_minor: MinorUnitsString;
  currency_code: string;
  confirmation_number?: string | null;
  notes?: string | null;
  version: number;
}

export interface NewEducationFundingInput {
  person_id: number;
  recorded_on: string;
  academic_term?: string | null;
  kind: EducationFundingKind | string;
  title: string;
  source_or_institution?: string | null;
  from_account_id?: number | null;
  amount_minor: MinorUnitsString;
  currency_code: string;
  confirmation_number?: string | null;
  notes?: string | null;
}

export interface UpdateEducationFundingPatch {
  expected_version?: number;
  person_id?: number;
  recorded_on?: string;
  academic_term?: string | null;
  kind?: EducationFundingKind | string;
  title?: string;
  source_or_institution?: string | null;
  from_account_id?: number | null;
  amount_minor?: MinorUnitsString;
  currency_code?: string;
  confirmation_number?: string | null;
  notes?: string | null;
}

export interface EducationFundingCurrencyTotalsDto {
  currency_code: string;
  scholarship_minor: MinorUnitsString;
  grant_minor: MinorUnitsString;
  withdrawal_529_minor: MinorUnitsString;
  out_of_pocket_minor: MinorUnitsString;
  tuition_minor: MinorUnitsString;
  total_funding_minor: MinorUnitsString;
  net_out_of_pocket_gap_minor: MinorUnitsString;
}

export interface EducationPersonSummaryDto {
  person_id: number;
  person_name: string;
  profile_count: number;
  courses_completed: number;
  courses_in_progress: number;
  courses_planned: number;
  courses_dropped: number;
  completed_credits_bps: number;
  funding_by_currency: EducationFundingCurrencyTotalsDto[];
}

export interface EducationOverviewDto {
  person_id?: number | null;
  profiles: EducationProfileDto[];
  courses: EducationCourseDto[];
  funding: EducationFundingDto[];
  per_person: EducationPersonSummaryDto[];
  total_courses_completed: number;
  total_courses_in_progress: number;
  total_courses_planned: number;
  total_courses_dropped: number;
  total_completed_credits_bps: number;
  total_funding_by_currency: EducationFundingCurrencyTotalsDto[];
}

export interface BookSettingsSummaryDto {
  reporting_currency: string;
  reporting_scale: number;
  time_zone: string;
  fresh_days: number;
  aging_days: number;
  idle_minutes: number;
  include_entities: boolean;
  sidebar_layout?: string[];
}

export interface UpdateBookSettingsPatch {
  reporting_currency?: string;
  time_zone?: string;
  fresh_days?: number;
  aging_days?: number;
  idle_minutes?: number;
  include_entities?: boolean;
  person_order?: number[];
  sidebar_layout?: string[];
}

export interface AuditLogFilterDto {
  entity_table?: string | null;
  action?: string | null;
  actor_token_id?: string | null;
  since?: string | null;
  until?: string | null;
  limit?: number | null;
}

export interface AuditLogEntryDto {
  id: number;
  recorded_at: string;
  actor_token_id?: string | null;
  mcp_session_id?: string | null;
  tool_name: string;
  entity_table: string;
  record_id?: string | null;
  action: string;
  summary: string;
}

export interface BookHealthReportDto {
  healthy: boolean;
  schema_version: number;
  expected_schema_version: number;
  applied_migrations: number[];
  internal_tables_ok: boolean;
  check_issues: string[];
  dropped_corrupt_runs: number[];
  table_row_counts: [string, number][];
  total_rows: number;
}

export interface BackupResultDto {
  dest_path: string;
  files_copied: number;
  bytes_copied: number;
}

export interface ExportableRegistersDto {
  book_name: string;
  registers: string[];
}

export interface ExportRegisterCsvReq {
  register: string;
  include_secrets: boolean;
  typed_book_name?: string | null;
  plaintext_confirmed?: boolean;
  output_path?: string | null;
}

export interface ExportRegisterCsvDto {
  register: string;
  include_secrets: boolean;
  csv: string;
  saved_path?: string | null;
}
