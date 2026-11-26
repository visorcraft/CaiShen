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

export interface RegisterLayoutDto {
  order: string[];
  hidden: string[];
  widths: Record<string, number>;
}

export interface DeviceSettingsDto {
  theme: ThemeId;
  language: string;
  high_contrast: boolean;
  reduced_motion: boolean;
  density: DensityMode;
  register_layouts: Record<string, RegisterLayoutDto>;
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
}

export interface BookStatusDto {
  unlocked: boolean;
  path?: string | null;
  time_zone?: string | null;
  idle_minutes: number;
  reporting_currency: string;
  reporting_scale?: number | null;
  today?: string | null;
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
}

export interface SecretFieldReq {
  entity:
    | "account"
    | "login"
    | "person"
    | "retirement_education_detail"
    | "policy"
    | "vehicle"
    | "card_extras"
    | "cash_account_extras";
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

export interface IpcErrorPayload {
  code: string;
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
