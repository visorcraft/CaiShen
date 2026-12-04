import { LedgerWriteButton, LedgerWriteForm, LedgerWriteInput } from "./LedgerWriteControls";
import { MaskedMoneyValue, MaskedValue, useNoPeekInputMask } from "./MaskedValue";
import { DateInputWithToday } from "./DateInputWithToday";
import { PasswordInput } from "./PasswordInput";
import { formatShortcut } from "./shortcutFormat";
import {
  Fragment,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type FormEvent,
  type KeyboardEvent,
} from "react";
import { useI18n } from "@/i18n/I18nProvider";
import {
  defaultCurrencyScale,
  formatInteger,
  minorUnitsToEditableString,
} from "@/i18n/format";
import type { StaticMessageId } from "@/i18n/keys";
import type { CaiShenClient } from "@/ipc/client";
import type {
  AccountRowDto,
  AutopayKind,
  CardRowDto,
  CardsViewDto,
  CashAccountRowDto,
  CashAccountsViewDto,
  PersonDto,
  SignupBonusStatus,
  SignupBonusViewDto,
  ViewMode,
} from "@/ipc/types";
import { AccountNotesBox } from "./AccountNotesBox";
import { beginEditorSecretLoad } from "./revealEditorSecrets";
import { AnnualFeeCountdownPill } from "./AnnualFeeCountdownPill";
import {
  BankAccountsFilterBar,
  filterBankAccounts,
  type BankKindFilter,
  type BankYieldFilter,
} from "./BankAccountsFilterBar";
import {
  BankAccountsKpiStrip,
  computeBankAccountsKpiMetrics,
  computeAccountEstimatedAnnualInterestMinor,
} from "./BankAccountsKpiStrip";
import { BankPromoCountdownBadge } from "./BankPromoCountdownBadge";
import {
  CardAutopayBadge,
  CardStatementClosePill,
} from "./CardAutopayAndCloseBadges";
import { CardDueCountdownPill } from "./CardDueCountdownPill";
import {
  CreditCardsFilterBar,
  filterCreditCards,
  type CardQuickFilter,
} from "./CreditCardsFilterBar";
import { CreditCardsKpiStrip, computeCreditCardsKpiMetrics } from "./CreditCardsKpiStrip";
import {
  CreditCardUtilizationBar,
  computeCardUtilizationBps,
} from "./CreditCardUtilizationBar";
import { EmptyState } from "./EmptyState";
import { FooterAndSnapshot } from "./FooterAndSnapshot";
import { Last4CopyPill } from "./Last4CopyPill";
import { useGlobalPersonFilter, useReportGlobalPersonCounts } from "@/hooks/useGlobalPersonFilter";
import { PersonFilterBar } from "./PersonFilterBar";
import { computeFilteredFooter } from "./RegisterGrid";
import { CollapsibleHeaderSection, HeaderSummaryAmount, ScreenHeader, useScreenChrome, withScreenChrome } from "./ScreenHeader";
import { SecretFieldControl } from "./SecretFieldControl";
import { SignupBonusPanel } from "./SignupBonusPanel";
import { localizeKind, StalenessBadge } from "./StalenessBadge";
import { StatusBanner, type BannerMessage } from "./StatusBanner";
import {
  ClosedBadge,
  StatusFilterBar,
  computeStatusCounts,
  filterNeedsClosedRows,
  isClosedOnDate,
  matchesStatusFilter,
  type AccountStatusFilter,
} from "./StatusFilterBar";
import { HideZeroToggleChip } from "./HideZeroToggleChip";
import { TabBar } from "./TabBar";
import { useToast } from "./ToastProvider";
import {
  BankAccountsSpreadsheet,
  CreditCardsSpreadsheet,
  ViewModeToggle,
} from "./spreadsheet";
import {
  closeInlineAccount,
  confirmInlineAccountUnchanged,
  openInlineLoginUrl,
  reopenInlineAccount,
  saveInlineAccountBalance,
  saveInlineAccountLoginUrl,
} from "./spreadsheet/sheetActions";
import { buildAccountContextMenuEntries, useContextMenu } from "./ContextMenu";
import {
  STANDARD_CADENCES,
  bpsToEditablePercent,
  formatBpsPercent,
  isZeroMinorBalance,
  parseOptionalMoneyMinor,
  parsePercentToBps as parseSharedPercentToBps,
  parseStrictPointsInteger,
} from "./formHelpers";
import { useScreenActions } from "./useScreenActions";
import { useSecretActions } from "./useSecretActions";

const CADENCES = STANDARD_CADENCES;

const BONUS_STATUSES: readonly {
  readonly code: SignupBonusStatus;
  readonly labelKey: StaticMessageId;
}[] = [
  { code: "not_applicable", labelKey: "cc-bonus-status-not-applicable" },
  { code: "unknown", labelKey: "cc-bonus-status-unknown" },
  { code: "in_progress", labelKey: "cc-bonus-status-in-progress" },
  { code: "met", labelKey: "cc-bonus-status-met" },
  { code: "posted", labelKey: "cc-bonus-status-posted" },
  { code: "expired", labelKey: "cc-bonus-status-expired" },
];

const AUTOPAY_MODES: readonly {
  readonly code: AutopayKind;
  readonly labelKey: StaticMessageId;
}[] = [
  { code: "none", labelKey: "cc-autopay-none" },
  { code: "minimum", labelKey: "cc-autopay-minimum" },
  { code: "statement", labelKey: "cc-autopay-statement" },
  { code: "fixed", labelKey: "cc-autopay-fixed" },
];

const parsePercentToBps = (raw: string): number | null =>
  parseSharedPercentToBps(raw, 999999);

function prefersReducedMotion(): boolean {
  if (typeof document !== "undefined" && document.documentElement.dataset.motion === "reduced") {
    return true;
  }
  if (typeof window !== "undefined" && typeof window.matchMedia === "function") {
    return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  }
  return false;
}

function focusFirstEditableControl(container: HTMLElement | null): void {
  if (!container) return;
  const firstInput = container.querySelector<HTMLElement>(
    "input:not([disabled]):not([type='hidden']), select:not([disabled]), textarea:not([disabled])",
  );
  firstInput?.focus();
}

interface CardExtrasDraft {
  full_number: string;
  clear_full_number: boolean;
  expiration: string;
  clear_expiration: boolean;
  cvv: string;
  clear_cvv: boolean;
  pin: string;
  clear_pin: boolean;
  last4: string;
  network: string;
  product: string;
  annual_fee_due_on: string;
  promo_apr_ends_on: string;
  payoff_payment_amount: string;
  payoff_cadence: string;
  payoff_target_date: string;
  signup_bonus_status: string;
  signup_bonus_spend_required: string;
  signup_bonus_spend_so_far: string;
  signup_bonus_deadline: string;
  signup_bonus_reward_text: string;
  autopay_kind: string;
  autopay_day: string;
  pay_from_account_id: string;
  debit_draws_from_account_id: string;
}

interface PriorProductDraft {
  changed_on: string;
  prior_name: string;
}

interface RewardRuleDraft {
  category: string;
  rate_percent: string;
  cap_amount: string;
  ends_on: string;
}

interface CashExtrasDraft {
  apy_percent: string;
  account_number: string;
  clear_account_number: boolean;
  last4: string;
  routing_number: string;
  member_number: string;
  clear_member_number: boolean;
  min_balance_waive_fee: string;
  monthly_fee: string;
  fee_waived_when: string;
  direct_deposit_req: string;
  overdraft_limit: string;
  promo_text: string;
  promo_ends_on: string;
  atm_rebate: string;
}

function cardRowToDraft(row: CardRowDto): CardExtrasDraft {
  const scale = row.account.currency_scale;
  return {
    full_number: row.full_number ?? row.account.account_number ?? "",
    clear_full_number: false,
    expiration: "",
    clear_expiration: false,
    cvv: "",
    clear_cvv: false,
    pin: "",
    clear_pin: false,
    last4: row.account.last4 ?? "",
    network: row.network ?? "",
    product: row.product ?? "",
    annual_fee_due_on: row.annual_fee_due_on ?? "",
    promo_apr_ends_on: row.promo_apr_ends_on ?? "",
    payoff_payment_amount: minorUnitsToEditableString(row.payoff_payment_amount_minor, scale),
    payoff_cadence: row.payoff_cadence ?? "",
    payoff_target_date: row.payoff_target_date ?? "",
    signup_bonus_status: row.signup_bonus_status || "not_applicable",
    signup_bonus_spend_required: minorUnitsToEditableString(
      row.signup_bonus_spend_required_minor,
      scale,
    ),
    signup_bonus_spend_so_far: minorUnitsToEditableString(
      row.signup_bonus_spend_so_far_minor,
      scale,
    ),
    signup_bonus_deadline: row.signup_bonus_deadline ?? "",
    signup_bonus_reward_text: row.signup_bonus_reward_text ?? "",
    autopay_kind: row.autopay_kind ?? "",
    autopay_day: row.autopay_day != null ? String(row.autopay_day) : "",
    pay_from_account_id: row.pay_from_account_id != null ? String(row.pay_from_account_id) : "",
    debit_draws_from_account_id:
      row.debit_draws_from_account_id != null ? String(row.debit_draws_from_account_id) : "",
  };
}

function cashRowToDraft(row: CashAccountRowDto): CashExtrasDraft {
  const scale = row.account.currency_scale;
  return {
    apy_percent: bpsToEditablePercent(row.apy_bps),
    account_number: row.account_number ?? row.account.account_number ?? "",
    clear_account_number: false,
    last4: row.account.last4 ?? "",
    routing_number: row.routing_number ?? "",
    member_number: "",
    clear_member_number: false,
    min_balance_waive_fee: minorUnitsToEditableString(row.min_balance_waive_fee_minor, scale),
    monthly_fee: minorUnitsToEditableString(row.monthly_fee_minor, scale),
    fee_waived_when: row.fee_waived_when ?? "",
    direct_deposit_req: row.direct_deposit_req ?? "",
    overdraft_limit: minorUnitsToEditableString(row.overdraft_limit_minor, scale),
    promo_text: row.promo_text ?? "",
    promo_ends_on: row.promo_ends_on ?? "",
    atm_rebate: row.atm_rebate ?? "",
  };
}

interface ExtrasEditorState {
  epoch: number;
  id: number | null;
  focusSeq: number;
}

export interface CardsCashExtrasScreenProps {
  client: CaiShenClient;
  /** Dedicated single-section mode ("cards" for Credit Cards, "cash" for Bank Accounts). */
  mode?: "cards" | "cash";
  cardsView: CardsViewDto;
  cashView: CashAccountsViewDto;
  allAccounts: AccountRowDto[];
  signupBonuses?: readonly SignupBonusViewDto[];
  people?: PersonDto[];
  cardsStatusFilter?: AccountStatusFilter;
  onCardsStatusFilterChange?: (next: AccountStatusFilter) => void;
  cashStatusFilter?: AccountStatusFilter;
  onCashStatusFilterChange?: (next: AccountStatusFilter) => void;
  viewMode?: ViewMode;
  onChangeViewMode?: (next: ViewMode) => void;
  maskAmounts?: boolean;
  readOnly?: boolean;
  enterAdvancesRow?: boolean;
  showZeroBalances?: boolean;
  onToggleShowZeroBalances?: (nextShowZero: boolean) => void;
  today: string;
  lockEpoch: number;
  reportingCurrency: string;
  reportingScale: number;
  onDataUpdated: () => Promise<void>;
  onLockedError: () => void;
  onSelectRow: (row: AccountRowDto) => void;
}

function buildCardDrafts(
  rows: readonly CardRowDto[],
  prev?: Record<number, CardExtrasDraft>,
): Record<number, CardExtrasDraft> {
  const next: Record<number, CardExtrasDraft> = {};
  for (const row of rows) {
    next[row.account.id] = prev?.[row.account.id] ?? cardRowToDraft(row);
  }
  return next;
}

function buildCardLoyaltyDrafts(
  rows: readonly CardRowDto[],
  prev?: Record<number, string>,
): Record<number, string> {
  const next: Record<number, string> = {};
  for (const row of rows) {
    if (row.loyalty_program_id != null) {
      next[row.account.id] =
        prev && row.account.id in prev
          ? (prev[row.account.id] ?? "")
          : (row.loyalty_points_balance ?? "");
    }
  }
  return next;
}

function buildPriorDrafts(
  rows: readonly CardRowDto[],
  prev?: Record<number, PriorProductDraft[]>,
): Record<number, PriorProductDraft[]> {
  const next: Record<number, PriorProductDraft[]> = {};
  for (const row of rows) {
    next[row.account.id] =
      prev?.[row.account.id] ??
      row.prior_products.map((p) => ({
        changed_on: p.changed_on,
        prior_name: p.prior_name,
      }));
  }
  return next;
}

function buildAuthUserDrafts(
  rows: readonly CardRowDto[],
  prev?: Record<number, number[]>,
): Record<number, number[]> {
  const next: Record<number, number[]> = {};
  for (const row of rows) {
    next[row.account.id] =
      prev?.[row.account.id] ?? row.authorized_users.map((u) => u.person_id);
  }
  return next;
}

function buildRewardDrafts(
  rows: readonly CardRowDto[],
  prev?: Record<number, RewardRuleDraft[]>,
): Record<number, RewardRuleDraft[]> {
  const next: Record<number, RewardRuleDraft[]> = {};
  for (const row of rows) {
    next[row.account.id] =
      prev?.[row.account.id] ??
      row.reward_rules.map((r) => ({
        category: r.category,
        rate_percent: bpsToEditablePercent(r.rate_bps),
        cap_amount: minorUnitsToEditableString(r.cap_amount_minor, row.account.currency_scale),
        ends_on: r.ends_on ?? "",
      }));
  }
  return next;
}

function buildCashDrafts(
  rows: readonly CashAccountRowDto[],
  prev?: Record<number, CashExtrasDraft>,
): Record<number, CashExtrasDraft> {
  const next: Record<number, CashExtrasDraft> = {};
  for (const row of rows) {
    next[row.account.id] = prev?.[row.account.id] ?? cashRowToDraft(row);
  }
  return next;
}

export const CardsCashExtrasScreen = withScreenChrome(function CardsCashExtrasScreen({
  client,
  mode,
  cardsView,
  cashView,
  allAccounts,
  signupBonuses = [],
  people = [],
  cardsStatusFilter,
  onCardsStatusFilterChange,
  cashStatusFilter,
  onCashStatusFilterChange,
  viewMode = "boxes",
  onChangeViewMode,
  maskAmounts = false,
  readOnly = false,
  enterAdvancesRow = true,
  showZeroBalances = true,
  onToggleShowZeroBalances,
  today,
  lockEpoch,
  reportingCurrency,
  reportingScale,
  onDataUpdated,
  onLockedError,
  onSelectRow,
}: CardsCashExtrasScreenProps) {
  const { locale, t, formatMoney, formatDate, formatError } = useI18n();
  const { onAddAccount } = useScreenChrome();
  const { openContextMenu } = useContextMenu();
  const { pushToast, getToastEpoch } = useToast();
  const noPeekInput = useNoPeekInputMask(maskAmounts, lockEpoch);
  const lockEpochRef = useRef(lockEpoch);
  lockEpochRef.current = lockEpoch;
  const activePeople = useMemo(() => people.filter((p) => !p.archived), [people]);
  const openAccounts = useMemo(
    () => allAccounts.filter((a) => !isClosedOnDate(a.closed_on, today)),
    [allAccounts, today],
  );
  const [localCardsStatus, setLocalCardsStatus] = useState<AccountStatusFilter>("open");
  const [localCashStatus, setLocalCashStatus] = useState<AccountStatusFilter>("open");
  const globalPersonFilter = useGlobalPersonFilter();
  const [localPersonId, setLocalPersonId] = useState<number | null>(null);
  const selectedPersonId = globalPersonFilter ? globalPersonFilter.selectedPersonId : localPersonId;
  const setSelectedPersonId = globalPersonFilter?.setSelectedPersonId ?? setLocalPersonId;
  const [cardFilterState, setCardFilterState] = useState<{
    epoch: number;
    quickFilter: CardQuickFilter;
    networkKey: string | null;
  }>({
    epoch: lockEpoch,
    quickFilter: "all",
    networkKey: null,
  });
  const cardQuickFilter: CardQuickFilter =
    cardFilterState.epoch === lockEpoch ? cardFilterState.quickFilter : "all";
  const cardNetworkFilter: string | null =
    cardFilterState.epoch === lockEpoch ? cardFilterState.networkKey : null;
  const hasActiveCardFilters = cardQuickFilter !== "all" || cardNetworkFilter !== null;
  const handleCardQuickFilterChange = useCallback(
    (next: CardQuickFilter) => {
      setCardFilterState((prev) => ({
        epoch: lockEpoch,
        quickFilter: next,
        networkKey: prev.epoch === lockEpoch ? prev.networkKey : null,
      }));
    },
    [lockEpoch],
  );
  const handleCardNetworkFilterChange = useCallback(
    (next: string | null) => {
      setCardFilterState((prev) => ({
        epoch: lockEpoch,
        quickFilter: prev.epoch === lockEpoch ? prev.quickFilter : "all",
        networkKey: next,
      }));
    },
    [lockEpoch],
  );
  const handleClearCardFilters = useCallback(() => {
    setCardFilterState({ epoch: lockEpoch, quickFilter: "all", networkKey: null });
  }, [lockEpoch]);
  const [bankFilterState, setBankFilterState] = useState<{
    epoch: number;
    kindFilter: BankKindFilter;
    yieldFilter: BankYieldFilter;
  }>({
    epoch: lockEpoch,
    kindFilter: "all",
    yieldFilter: "all",
  });
  const bankKindFilter: BankKindFilter =
    bankFilterState.epoch === lockEpoch ? bankFilterState.kindFilter : "all";
  const bankYieldFilter: BankYieldFilter =
    bankFilterState.epoch === lockEpoch ? bankFilterState.yieldFilter : "all";
  const hasActiveBankFilters = bankKindFilter !== "all" || bankYieldFilter !== "all";
  const handleBankKindFilterChange = useCallback(
    (next: BankKindFilter) => {
      setBankFilterState((prev) => ({
        epoch: lockEpoch,
        kindFilter: next,
        yieldFilter: prev.epoch === lockEpoch ? prev.yieldFilter : "all",
      }));
    },
    [lockEpoch],
  );
  const handleBankYieldFilterChange = useCallback(
    (next: BankYieldFilter) => {
      setBankFilterState((prev) => ({
        epoch: lockEpoch,
        kindFilter: prev.epoch === lockEpoch ? prev.kindFilter : "all",
        yieldFilter: next,
      }));
    },
    [lockEpoch],
  );
  const handleClearBankFilters = useCallback(() => {
    setBankFilterState({ epoch: lockEpoch, kindFilter: "all", yieldFilter: "all" });
  }, [lockEpoch]);
  const [editingCardState, setEditingCardState] = useState<ExtrasEditorState>({
    epoch: lockEpoch,
    id: null,
    focusSeq: 0,
  });
  const [editingCashState, setEditingCashState] = useState<ExtrasEditorState>({
    epoch: lockEpoch,
    id: null,
    focusSeq: 0,
  });
  const editingCardId = editingCardState.epoch === lockEpoch ? editingCardState.id : null;
  const editingCashId = editingCashState.epoch === lockEpoch ? editingCashState.id : null;
  const activeCardFormRef = useRef<HTMLFormElement | null>(null);
  const activeCashFormRef = useRef<HTMLFormElement | null>(null);
  const cardSecretLoadGen = useRef(0);
  const cashSecretLoadGen = useRef(0);
  const effectiveCardsStatus = cardsStatusFilter ?? localCardsStatus;
  const effectiveCashStatus = cashStatusFilter ?? localCashStatus;
  const handleCardsStatusChange = onCardsStatusFilterChange ?? setLocalCardsStatus;
  const handleCashStatusChange = onCashStatusFilterChange ?? setLocalCashStatus;

  useEffect(() => {
    setCardDrafts(buildCardDrafts(cardsView.rows));
    setCashDrafts(buildCashDrafts(cashView.rows));
    setLocalPersonId(null);
    setCardFilterState({ epoch: lockEpoch, quickFilter: "all", networkKey: null });
    setBankFilterState({ epoch: lockEpoch, kindFilter: "all", yieldFilter: "all" });
    setEditingCardState((prev) => ({ ...prev, epoch: lockEpoch, id: null }));
    setEditingCashState((prev) => ({ ...prev, epoch: lockEpoch, id: null }));
  }, [lockEpoch]);

  useEffect(() => {
    if (editingCardId === null) {
      return;
    }
    const formEl = activeCardFormRef.current;
    if (!formEl) {
      return;
    }
    if (typeof formEl.scrollIntoView === "function") {
      formEl.scrollIntoView({
        behavior: prefersReducedMotion() ? "auto" : "smooth",
        block: "nearest",
      });
    }
    focusFirstEditableControl(formEl);
  }, [editingCardId, editingCardState.focusSeq, lockEpoch]);

  useEffect(() => {
    if (editingCashId === null) {
      return;
    }
    const formEl = activeCashFormRef.current;
    if (!formEl) {
      return;
    }
    if (typeof formEl.scrollIntoView === "function") {
      formEl.scrollIntoView({
        behavior: prefersReducedMotion() ? "auto" : "smooth",
        block: "nearest",
      });
    }
    focusFirstEditableControl(formEl);
  }, [editingCashId, editingCashState.focusSeq, lockEpoch]);

  useEffect(() => {
    if (localPersonId !== null && !activePeople.some((p) => p.id === localPersonId)) {
      setLocalPersonId(null);
    }
  }, [activePeople, localPersonId]);

  const selectedPersonName = useMemo(
    () => activePeople.find((p) => p.id === selectedPersonId)?.preferred_name ?? "",
    [activePeople, selectedPersonId],
  );

  const cardsStatusCounts = useMemo(
    () =>
      computeStatusCounts(
        cardsView.rows.filter(
          (r) => showZeroBalances || !isZeroMinorBalance(r.account.balance_minor),
        ),
        (r) => isClosedOnDate(r.account.closed_on, today),
        effectiveCardsStatus,
        filterNeedsClosedRows(effectiveCardsStatus),
      ),
    [cardsView.rows, effectiveCardsStatus, showZeroBalances, today],
  );

  const cardsBeforePersonFilter = useMemo(
    () =>
      cardsView.rows.filter(
        (r) =>
          matchesStatusFilter(isClosedOnDate(r.account.closed_on, today), effectiveCardsStatus) &&
          (showZeroBalances || !isZeroMinorBalance(r.account.balance_minor)),
      ),
    [cardsView.rows, effectiveCardsStatus, showZeroBalances, today],
  );
  const cardsCountsByPerson = useMemo(() => {
    const counts = new Map<number, number>();
    for (const r of cardsBeforePersonFilter) {
      for (const ownerId of new Set(r.account.owner_ids)) {
        counts.set(ownerId, (counts.get(ownerId) ?? 0) + 1);
      }
    }
    return counts;
  }, [cardsBeforePersonFilter]);
  const cardsAfterPersonFilter = useMemo(
    () =>
      selectedPersonId === null
        ? cardsBeforePersonFilter
        : cardsBeforePersonFilter.filter((r) => r.account.owner_ids.includes(selectedPersonId)),
    [cardsBeforePersonFilter, selectedPersonId],
  );
  const displayedCards = useMemo(
    () =>
      filterCreditCards(cardsAfterPersonFilter, signupBonuses, {
        quickFilter: cardQuickFilter,
        networkKey: cardNetworkFilter,
      }),
    [cardNetworkFilter, cardQuickFilter, cardsAfterPersonFilter, signupBonuses],
  );
  const hiddenZeroCardsCount = useMemo(() => {
    if (showZeroBalances) {
      return 0;
    }
    let count = 0;
    for (const r of cardsView.rows) {
      if (
        matchesStatusFilter(isClosedOnDate(r.account.closed_on, today), effectiveCardsStatus) &&
        (selectedPersonId === null || r.account.owner_ids.includes(selectedPersonId)) &&
        isZeroMinorBalance(r.account.balance_minor)
      ) {
        count += 1;
      }
    }
    return count;
  }, [cardsView.rows, effectiveCardsStatus, selectedPersonId, showZeroBalances, today]);
  const cashStatusCounts = useMemo(
    () =>
      computeStatusCounts(
        cashView.rows.filter(
          (r) => showZeroBalances || !isZeroMinorBalance(r.account.balance_minor),
        ),
        (r) => isClosedOnDate(r.account.closed_on, today),
        effectiveCashStatus,
        filterNeedsClosedRows(effectiveCashStatus),
      ),
    [cashView.rows, effectiveCashStatus, showZeroBalances, today],
  );

  const cashBeforePersonFilter = useMemo(
    () =>
      cashView.rows.filter(
        (r) =>
          matchesStatusFilter(isClosedOnDate(r.account.closed_on, today), effectiveCashStatus) &&
          (showZeroBalances || !isZeroMinorBalance(r.account.balance_minor)),
      ),
    [cashView.rows, effectiveCashStatus, showZeroBalances, today],
  );
  const cashCountsByPerson = useMemo(() => {
    const counts = new Map<number, number>();
    for (const r of cashBeforePersonFilter) {
      for (const ownerId of new Set(r.account.owner_ids)) {
        counts.set(ownerId, (counts.get(ownerId) ?? 0) + 1);
      }
    }
    return counts;
  }, [cashBeforePersonFilter]);
  const cashAfterPersonFilter = useMemo(
    () =>
      selectedPersonId === null
        ? cashBeforePersonFilter
        : cashBeforePersonFilter.filter((r) => r.account.owner_ids.includes(selectedPersonId)),
    [cashBeforePersonFilter, selectedPersonId],
  );
  const displayedCash = useMemo(
    () => filterBankAccounts(cashAfterPersonFilter, bankKindFilter, bankYieldFilter, today),
    [bankKindFilter, bankYieldFilter, cashAfterPersonFilter, today],
  );
  const hiddenZeroCashCount = useMemo(() => {
    if (showZeroBalances) {
      return 0;
    }
    let count = 0;
    for (const r of cashView.rows) {
      if (
        matchesStatusFilter(isClosedOnDate(r.account.closed_on, today), effectiveCashStatus) &&
        (selectedPersonId === null || r.account.owner_ids.includes(selectedPersonId)) &&
        isZeroMinorBalance(r.account.balance_minor)
      ) {
        count += 1;
      }
    }
    return count;
  }, [cashView.rows, effectiveCashStatus, selectedPersonId, showZeroBalances, today]);
  const visibleCardSignupBonuses = useMemo(() => {
    if (selectedPersonId === null && !hasActiveCardFilters) {
      return signupBonuses;
    }
    const visibleIds = new Set(displayedCards.map((r) => r.account.id));
    return signupBonuses.filter((b) => visibleIds.has(b.account_id));
  }, [displayedCards, hasActiveCardFilters, selectedPersonId, signupBonuses]);
  const visibleCashSignupBonuses = useMemo(() => {
    if (selectedPersonId === null && !hasActiveBankFilters) {
      return signupBonuses;
    }
    const visibleIds = new Set(displayedCash.map((r) => r.account.id));
    return signupBonuses.filter((b) => visibleIds.has(b.account_id));
  }, [displayedCash, hasActiveBankFilters, selectedPersonId, signupBonuses]);
  const cardAccountRows = useMemo(() => displayedCards.map((r) => r.account), [displayedCards]);
  const cashAccountRows = useMemo(() => displayedCash.map((r) => r.account), [displayedCash]);
  const effectiveCardsFooter = useMemo(
    () =>
      effectiveCardsStatus === "closed" ||
      !showZeroBalances ||
      selectedPersonId !== null ||
      hasActiveCardFilters
        ? computeFilteredFooter(
            cardAccountRows,
            cardsView.footer,
            selectedPersonId,
            reportingCurrency,
            today,
          )
        : cardsView.footer,
    [
      cardAccountRows,
      cardsView.footer,
      effectiveCardsStatus,
      hasActiveCardFilters,
      reportingCurrency,
      selectedPersonId,
      showZeroBalances,
      today,
    ],
  );
  const effectiveCashFooter = useMemo(
    () =>
      effectiveCashStatus === "closed" ||
      !showZeroBalances ||
      selectedPersonId !== null ||
      hasActiveBankFilters
        ? computeFilteredFooter(
            cashAccountRows,
            cashView.footer,
            selectedPersonId,
            reportingCurrency,
            today,
          )
        : cashView.footer,
    [
      cashAccountRows,
      cashView.footer,
      effectiveCashStatus,
      hasActiveBankFilters,
      reportingCurrency,
      selectedPersonId,
      showZeroBalances,
      today,
    ],
  );

  const [tab, setTab] = useState<"cards" | "cash">(mode ?? "cards");
  const activeTab: "cards" | "cash" = mode ?? tab;
  const [banner, setBanner] = useState<BannerMessage | null>(null);
  const accountCtx = useMemo(
    () => ({
      client,
      today,
      onDataUpdated,
      onLockedError,
      onBanner: setBanner,
      pushToast,
      getToastEpoch,
      t,
      formatError,
    }),
    [client, formatError, getToastEpoch, onDataUpdated, onLockedError, pushToast, t, today],
  );

  const secretActions = useSecretActions({
    client,
    lockEpoch,
    onLockedError,
    onNotice: setBanner,
  });

  // The spreadsheet view preloads card CVV and expiration while Privacy Mode is off and
  // shares this controller. Purge here, not only inside the sheet: Privacy Mode on drops
  // every revealed secret, and leaving the sheet drops the ones it loaded automatically.
  // Layout effect so that plaintext is gone before the browser paints Boxes.
  const secretActionsRef = useRef(secretActions);
  const cardRowsRef = useRef(cardsView.rows);
  cardRowsRef.current = cardsView.rows;
  useEffect(() => {
    secretActionsRef.current = secretActions;
  }, [secretActions]);
  useLayoutEffect(() => {
    if (maskAmounts) {
      secretActionsRef.current.clearRevealed();
      return;
    }
    if (viewMode !== "spreadsheet") {
      const reqs = cardRowsRef.current.flatMap((row) => [
        { entity: "card_extras" as const, id: row.account.id, field: "cvv" },
        { entity: "card_extras" as const, id: row.account.id, field: "expiration" },
      ]);
      if (reqs.length > 0) {
        secretActionsRef.current.hide(...reqs);
      }
    }
  }, [maskAmounts, viewMode]);

  const [cardDrafts, setCardDrafts] = useState<Record<number, CardExtrasDraft>>(() =>
    buildCardDrafts(cardsView.rows),
  );
  const [cardLoyaltyDrafts, setCardLoyaltyDrafts] = useState<Record<number, string>>(() =>
    buildCardLoyaltyDrafts(cardsView.rows),
  );
  const [priorDrafts, setPriorDrafts] = useState<Record<number, PriorProductDraft[]>>(() =>
    buildPriorDrafts(cardsView.rows),
  );
  const [authUserDrafts, setAuthUserDrafts] = useState<Record<number, number[]>>(() =>
    buildAuthUserDrafts(cardsView.rows),
  );
  const [rewardDrafts, setRewardDrafts] = useState<Record<number, RewardRuleDraft[]>>(() =>
    buildRewardDrafts(cardsView.rows),
  );
  const [busyCardId, setBusyCardId] = useState<number | null>(null);

  const [cashDrafts, setCashDrafts] = useState<Record<number, CashExtrasDraft>>(() =>
    buildCashDrafts(cashView.rows),
  );
  const [busyCashId, setBusyCashId] = useState<number | null>(null);

  const prevCardsRowsRef = useRef(cardsView.rows);
  const prevCashRowsRef = useRef(cashView.rows);

  useEffect(() => {
    if (prevCardsRowsRef.current === cardsView.rows) {
      return;
    }
    prevCardsRowsRef.current = cardsView.rows;
    setCardDrafts((prev) => buildCardDrafts(cardsView.rows, prev));
    setCardLoyaltyDrafts((prev) => buildCardLoyaltyDrafts(cardsView.rows, prev));
    setPriorDrafts((prev) => buildPriorDrafts(cardsView.rows, prev));
    setAuthUserDrafts((prev) => buildAuthUserDrafts(cardsView.rows, prev));
    setRewardDrafts((prev) => buildRewardDrafts(cardsView.rows, prev));
  }, [cardsView.rows]);

  useEffect(() => {
    if (prevCashRowsRef.current === cashView.rows) {
      return;
    }
    prevCashRowsRef.current = cashView.rows;
    setCashDrafts((prev) => buildCashDrafts(cashView.rows, prev));
  }, [cashView.rows]);

  const { handleError, openExternalUrl: handleOpenLogin } = useScreenActions({
    client,
    onLockedError,
    onBanner: setBanner,
    onConflict: onDataUpdated,
  });

  const parseOptMoney = (raw: string, scale: number): string | null =>
    parseOptionalMoneyMinor(raw, scale, locale);

  const updateCardDraft = (accountId: number, patch: Partial<CardExtrasDraft>) => {
    setCardDrafts((prev) => {
      const base =
        prev[accountId] ??
        (() => {
          const found = cardsView.rows.find((r) => r.account.id === accountId);
          return found ? cardRowToDraft(found) : null;
        })();
      if (!base) return prev;
      return { ...prev, [accountId]: { ...base, ...patch } };
    });
  };

  const updateCashDraft = (accountId: number, patch: Partial<CashExtrasDraft>) => {
    setCashDrafts((prev) => {
      const base =
        prev[accountId] ??
        (() => {
          const found = cashView.rows.find((r) => r.account.id === accountId);
          return found ? cashRowToDraft(found) : null;
        })();
      if (!base) return prev;
      return { ...prev, [accountId]: { ...base, ...patch } };
    });
  };

  const loadStoredCardSecrets = (row: CardRowDto) => {
    const accountId = row.account.id;
    const storedNumber = (row.full_number ?? row.account.account_number ?? "").trim();
    beginEditorSecretLoad(
      client,
      [
        ...(row.has_full_number && !storedNumber
          ? [{ entity: "card_extras" as const, id: accountId, field: "full_number" }]
          : []),
        ...(row.has_expiration
          ? [{ entity: "card_extras" as const, id: accountId, field: "expiration" }]
          : []),
        ...(row.has_cvv ? [{ entity: "card_extras" as const, id: accountId, field: "cvv" }] : []),
        ...(row.has_pin ? [{ entity: "card_extras" as const, id: accountId, field: "pin" }] : []),
      ],
      {
        generation: cardSecretLoadGen,
        epoch: lockEpochRef,
        onLocked: onLockedError,
        apply: (values) => {
          setCardDrafts((prev) => {
            const current = prev[accountId];
            if (!current) return prev;
            const next = { ...current };
            let changed = false;
            const fill = (
              field: "full_number" | "expiration" | "cvv" | "pin",
              clear: boolean,
            ) => {
              const value = values[field];
              if (!value || next[field] !== "" || clear) return;
              next[field] = value;
              changed = true;
            };
            fill("full_number", next.clear_full_number);
            fill("expiration", next.clear_expiration);
            fill("cvv", next.clear_cvv);
            fill("pin", next.clear_pin);
            if (!changed) return prev;
            return { ...prev, [accountId]: next };
          });
        },
      },
    );
  };

  const loadStoredCashSecrets = (row: CashAccountRowDto) => {
    const accountId = row.account.id;
    const storedNumber = (row.account_number ?? row.account.account_number ?? "").trim();
    beginEditorSecretLoad(
      client,
      [
        ...(row.has_account_number && !storedNumber
          ? [{ entity: "cash_account_extras" as const, id: accountId, field: "account_number" }]
          : []),
        ...(row.has_member_number
          ? [{ entity: "cash_account_extras" as const, id: accountId, field: "member_number" }]
          : []),
      ],
      {
        generation: cashSecretLoadGen,
        epoch: lockEpochRef,
        onLocked: onLockedError,
        apply: (values) => {
          setCashDrafts((prev) => {
            const current = prev[accountId];
            if (!current) return prev;
            const next = { ...current };
            let changed = false;
            const accountNumber = values.account_number;
            if (accountNumber && next.account_number === "" && !next.clear_account_number) {
              next.account_number = accountNumber;
              changed = true;
            }
            const memberNumber = values.member_number;
            if (memberNumber && next.member_number === "" && !next.clear_member_number) {
              next.member_number = memberNumber;
              changed = true;
            }
            if (!changed) return prev;
            return { ...prev, [accountId]: next };
          });
        },
      },
    );
  };

  const openCardEditor = (row: CardRowDto) => {
    if (readOnly) return;
    if (editingCardId !== row.account.id) {
      setCardDrafts((prev) => ({ ...prev, [row.account.id]: cardRowToDraft(row) }));
      // Expiration, CVV, and PIN are omitted from the card list. The full number
      // is included when the book attached it; otherwise the editor reveals it.
      loadStoredCardSecrets(row);
    }
    setEditingCardState((prev) => ({
      epoch: lockEpoch,
      id: row.account.id,
      focusSeq: prev.focusSeq + 1,
    }));
  };

  const cancelCardEditor = (row: CardRowDto) => {
    cardSecretLoadGen.current += 1;
    setCardDrafts((prev) => ({ ...prev, [row.account.id]: cardRowToDraft(row) }));
    setEditingCardState((prev) => ({ ...prev, epoch: lockEpoch, id: null }));
  };

  const openCashEditor = (row: CashAccountRowDto) => {
    if (readOnly) return;
    if (editingCashId !== row.account.id) {
      setCashDrafts((prev) => ({ ...prev, [row.account.id]: cashRowToDraft(row) }));
      // Account numbers ride on the list when the book attached them. Member
      // numbers never do, so the editor reveals whichever secret is still blank.
      loadStoredCashSecrets(row);
    }
    setEditingCashState((prev) => ({
      epoch: lockEpoch,
      id: row.account.id,
      focusSeq: prev.focusSeq + 1,
    }));
  };

  const cancelCashEditor = (row: CashAccountRowDto) => {
    cashSecretLoadGen.current += 1;
    setCashDrafts((prev) => ({ ...prev, [row.account.id]: cashRowToDraft(row) }));
    setEditingCashState((prev) => ({ ...prev, epoch: lockEpoch, id: null }));
  };

  const submitCardExtras = async (row: CardRowDto) => {
    if (readOnly) return;
    const draft = cardDrafts[row.account.id];
    if (!draft) return;

    const autopayDay = draft.autopay_day.trim() ? Number(draft.autopay_day.trim()) : null;
    if (autopayDay !== null && (!Number.isInteger(autopayDay) || autopayDay < 1 || autopayDay > 31)) {
      setBanner({ kind: "error", text: formatError("invalid_constraint") });
      return;
    }

    const startEpoch = lockEpochRef.current;
    setBusyCardId(row.account.id);
    setBanner(null);
    try {
      const scale = row.account.currency_scale ?? defaultCurrencyScale(row.account.currency);
      const payoffAmount = parseOptMoney(draft.payoff_payment_amount, scale);
      const spendRequired = parseOptMoney(draft.signup_bonus_spend_required, scale);
      const spendSoFar = parseOptMoney(draft.signup_bonus_spend_so_far, scale);

      const existingFullNumber = (row.full_number ?? row.account.account_number ?? "").trim();
      const trimmedFullNumber = draft.full_number.trim();
      const shouldClearFullNumber =
        draft.clear_full_number || (existingFullNumber.length > 0 && trimmedFullNumber.length === 0);
      const fullNumberChanged = trimmedFullNumber !== existingFullNumber;
      const derivedLast4 =
        fullNumberChanged && trimmedFullNumber.length > 0 && draft.last4.trim() === (row.account.last4 ?? "").trim()
          ? null
          : draft.last4.trim() || null;

      const updated = await client.setCardExtras({
        account_id: row.account.id,
        full_number: shouldClearFullNumber ? null : trimmedFullNumber || null,
        clear_full_number: shouldClearFullNumber,
        expiration: draft.expiration.trim() || null,
        clear_expiration: draft.clear_expiration,
        cvv: draft.cvv.trim() || null,
        clear_cvv: draft.clear_cvv,
        pin: draft.pin.trim() || null,
        clear_pin: draft.clear_pin,
        last4: shouldClearFullNumber && draft.last4.trim() === (row.account.last4 ?? "").trim() ? null : derivedLast4,
        network: draft.network.trim() || null,
        product: draft.product.trim() || null,
        annual_fee_due_on: draft.annual_fee_due_on.trim() || null,
        promo_apr_ends_on: draft.promo_apr_ends_on.trim() || null,
        payoff_payment_amount_minor: payoffAmount,
        payoff_cadence: draft.payoff_cadence || null,
        payoff_target_date: draft.payoff_target_date.trim() || null,
        signup_bonus_status: draft.signup_bonus_status || "not_applicable",
        signup_bonus_spend_required_minor: spendRequired,
        signup_bonus_spend_so_far_minor: spendSoFar,
        signup_bonus_deadline: draft.signup_bonus_deadline.trim() || null,
        signup_bonus_reward_text: draft.signup_bonus_reward_text.trim() || null,
        autopay_kind: draft.autopay_kind || null,
        autopay_day: autopayDay,
        pay_from_account_id: draft.pay_from_account_id ? Number(draft.pay_from_account_id) : null,
        debit_draws_from_account_id: draft.debit_draws_from_account_id
          ? Number(draft.debit_draws_from_account_id)
          : null,
      });

      // Reset transient secret inputs and purge stale revealed secret cache for this card.
      if (lockEpochRef.current !== startEpoch) return;
      setCardDrafts((prev) => ({ ...prev, [row.account.id]: cardRowToDraft(updated) }));
      secretActions.hide(
        { entity: "card_extras", id: row.account.id, field: "full_number" },
        { entity: "card_extras", id: row.account.id, field: "expiration" },
        { entity: "card_extras", id: row.account.id, field: "cvv" },
        { entity: "card_extras", id: row.account.id, field: "pin" },
      );
      await onDataUpdated();
      if (lockEpochRef.current !== startEpoch) {
        return;
      }
      setEditingCardState((prev) => prev.id === row.account.id ? { ...prev, id: null } : prev);
      setBanner({ kind: "success", text: t("cc-card-extras-saved", { name: row.account.name }) });
      pushToast({
        kind: "success",
        text: t("card-extras-saved-toast", { name: row.account.name }),
      });
    } catch (err) {
      if (lockEpochRef.current === startEpoch) {
        handleError(err);
      }
    } finally {
      setBusyCardId(null);
    }
  };

  const handleSaveCardExtras = async (e: FormEvent, row: CardRowDto) => {
    e.preventDefault();
    await submitCardExtras(row);
  };

  const handleCardFormKeyDown = (e: KeyboardEvent<HTMLFormElement>, row: CardRowDto) => {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      e.nativeEvent.stopPropagation();
      cancelCardEditor(row);
      return;
    }
    if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      e.stopPropagation();
      e.nativeEvent.stopPropagation();
      if (busyCardId !== row.account.id) {
        void submitCardExtras(row);
      }
    }
  };

  const handleSavePriorProducts = async (row: CardRowDto) => {
    const items = (priorDrafts[row.account.id] ?? [])
      .map((item) => ({
        changed_on: item.changed_on.trim(),
        prior_name: item.prior_name.trim(),
      }))
      .filter((item) => item.changed_on || item.prior_name);

    setBusyCardId(row.account.id);
    setBanner(null);
    try {
      const saved = await client.setCardPriorProducts({
        account_id: row.account.id,
        items,
      });
      setPriorDrafts((prev) => ({
        ...prev,
        [row.account.id]: saved.map((p) => ({
          changed_on: p.changed_on,
          prior_name: p.prior_name,
        })),
      }));
      await onDataUpdated();
      setBanner({ kind: "success", text: t("cc-prior-saved", { name: row.account.name }) });
    } catch (err) {
      handleError(err);
    } finally {
      setBusyCardId(null);
    }
  };

  const handleSaveAuthorizedUsers = async (row: CardRowDto) => {
    const personIds = authUserDrafts[row.account.id] ?? [];
    setBusyCardId(row.account.id);
    setBanner(null);
    try {
      const saved = await client.setCardAuthorizedUsers({
        account_id: row.account.id,
        person_ids: personIds,
      });
      setAuthUserDrafts((prev) => ({
        ...prev,
        [row.account.id]: saved.map((u) => u.person_id),
      }));
      await onDataUpdated();
      setBanner({ kind: "success", text: t("cc-auth-users-saved", { name: row.account.name }) });
    } catch (err) {
      handleError(err);
    } finally {
      setBusyCardId(null);
    }
  };

  const handleSaveRewardRules = async (row: CardRowDto) => {
    const drafts = (rewardDrafts[row.account.id] ?? []).filter((r) => r.category.trim().length > 0);
    setBusyCardId(row.account.id);
    setBanner(null);
    try {
      const scale = row.account.currency_scale ?? defaultCurrencyScale(row.account.currency);
      const rules = [];
      for (const r of drafts) {
        const bps = parsePercentToBps(r.rate_percent);
        if (bps === null || Number.isNaN(bps)) {
          setBanner({ kind: "error", text: formatError("invalid_constraint") });
          setBusyCardId(null);
          return;
        }
        const cap = parseOptMoney(r.cap_amount, scale);
        rules.push({
          category: r.category.trim(),
          rate_bps: bps,
          cap_amount_minor: cap,
          ends_on: r.ends_on.trim() || null,
        });
      }
      const saved = await client.setCardRewardRules({
        account_id: row.account.id,
        rules,
      });
      setRewardDrafts((prev) => ({
        ...prev,
        [row.account.id]: saved.map((r) => ({
          category: r.category,
          rate_percent: bpsToEditablePercent(r.rate_bps),
          cap_amount: minorUnitsToEditableString(r.cap_amount_minor, row.account.currency_scale),
          ends_on: r.ends_on ?? "",
        })),
      }));
      await onDataUpdated();
      setBanner({ kind: "success", text: t("cc-reward-saved", { name: row.account.name }) });
    } catch (err) {
      handleError(err);
    } finally {
      setBusyCardId(null);
    }
  };

  const submitCashExtras = async (row: CashAccountRowDto) => {
    if (readOnly) return;
    const draft = cashDrafts[row.account.id];
    if (!draft) return;

    const apyBps = parsePercentToBps(draft.apy_percent);
    if (apyBps !== null && Number.isNaN(apyBps)) {
      setBanner({ kind: "error", text: formatError("invalid_constraint") });
      return;
    }

    const startEpoch = lockEpochRef.current;
    setBusyCashId(row.account.id);
    setBanner(null);
    try {
      const scale = row.account.currency_scale ?? defaultCurrencyScale(row.account.currency);
      const minBal = parseOptMoney(draft.min_balance_waive_fee, scale);
      const monthlyFee = parseOptMoney(draft.monthly_fee, scale);
      const overdraft = parseOptMoney(draft.overdraft_limit, scale);

      const existingAcctNumber = (row.account_number ?? row.account.account_number ?? "").trim();
      const trimmedAcctNumber = draft.account_number.trim();
      const shouldClearAcctNumber =
        draft.clear_account_number || (existingAcctNumber.length > 0 && trimmedAcctNumber.length === 0);
      const acctNumberChanged = trimmedAcctNumber !== existingAcctNumber;
      const derivedLast4 =
        acctNumberChanged && trimmedAcctNumber.length > 0 && draft.last4.trim() === (row.account.last4 ?? "").trim()
          ? null
          : draft.last4.trim() || null;

      const updated = await client.setCashAccountExtras({
        account_id: row.account.id,
        apy_bps: apyBps,
        account_number: shouldClearAcctNumber ? null : trimmedAcctNumber || null,
        clear_account_number: shouldClearAcctNumber,
        last4: shouldClearAcctNumber && draft.last4.trim() === (row.account.last4 ?? "").trim() ? null : derivedLast4,
        routing_number: draft.routing_number.trim() || null,
        member_number: draft.member_number.trim() || null,
        clear_member_number: draft.clear_member_number,
        min_balance_waive_fee_minor: minBal,
        monthly_fee_minor: monthlyFee,
        fee_waived_when: draft.fee_waived_when.trim() || null,
        direct_deposit_req: draft.direct_deposit_req.trim() || null,
        overdraft_limit_minor: overdraft,
        promo_text: draft.promo_text.trim() || null,
        promo_ends_on: draft.promo_ends_on.trim() || null,
        atm_rebate: draft.atm_rebate.trim() || null,
      });

      if (lockEpochRef.current !== startEpoch) return;
      setCashDrafts((prev) => ({ ...prev, [row.account.id]: cashRowToDraft(updated) }));
      secretActions.hide(
        { entity: "cash_account_extras", id: row.account.id, field: "account_number" },
        { entity: "cash_account_extras", id: row.account.id, field: "member_number" },
      );
      await onDataUpdated();
      if (lockEpochRef.current !== startEpoch) {
        return;
      }
      setEditingCashState((prev) => prev.id === row.account.id ? { ...prev, id: null } : prev);
      setBanner({ kind: "success", text: t("cc-cash-extras-saved", { name: row.account.name }) });
      pushToast({
        kind: "success",
        text: t("bank-extras-saved-toast", { name: row.account.name }),
      });
    } catch (err) {
      if (lockEpochRef.current === startEpoch) {
        handleError(err);
      }
    } finally {
      setBusyCashId(null);
    }
  };

  const handleSaveCashExtras = async (e: FormEvent, row: CashAccountRowDto) => {
    e.preventDefault();
    await submitCashExtras(row);
  };

  const handleCashFormKeyDown = (e: KeyboardEvent<HTMLFormElement>, row: CashAccountRowDto) => {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      e.nativeEvent.stopPropagation();
      cancelCashEditor(row);
      return;
    }
    if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      e.stopPropagation();
      e.nativeEvent.stopPropagation();
      if (busyCashId !== row.account.id) {
        void submitCashExtras(row);
      }
    }
  };

  const localizeBonusStatus = (status: string): string => {
    const found = BONUS_STATUSES.find((s) => s.code === status);
    return found ? t(found.labelKey) : status;
  };

  const handleSaveCardLoyaltyPoints = async (row: CardRowDto) => {
    if (row.loyalty_program_id == null || !row.loyalty_program_name) return;
    const parsedPoints = parseStrictPointsInteger(cardLoyaltyDrafts[row.account.id] ?? "", {
      allowNegative: false,
    });
    if (parsedPoints === "INVALID") {
      setBanner({ kind: "error", text: formatError("invalid_constraint") });
      return;
    }
    setBusyCardId(row.account.id);
    setBanner(null);
    try {
      const updated = await client.saveLoyaltyBalance({
        program_id: row.loyalty_program_id,
        expected_version: row.loyalty_program_version ?? 1,
        balance: parsedPoints,
        as_of: today || null,
      });
      const nextVal = updated.balance ?? "";
      setCardLoyaltyDrafts((prev) => {
        const next = { ...prev };
        for (const r of cardsView.rows) {
          if (r.loyalty_program_id === row.loyalty_program_id) {
            next[r.account.id] = nextVal;
          }
        }
        return next;
      });
      await onDataUpdated();
      setBanner({
        kind: "success",
        text: t("cc-card-loyalty-saved", { program: row.loyalty_program_name }),
      });
    } catch (err) {
      handleError(err);
    } finally {
      setBusyCardId(null);
    }
  };

  const renderSecretRow = (
    entity: "card_extras" | "cash_account_extras",
    id: number,
    field: string,
    labelKey: StaticMessageId,
    hasSecret: boolean,
    testIdPrefix: string,
    unmaskedValue?: string | null,
    maskedDisplay?: string,
  ) => {
    const req = { entity, id, field };
    return (
      <SecretFieldControl
        key={`${entity}:${id}:${field}`}
        layout="inline"
        label={t(labelKey)}
        hasSecret={hasSecret}
        isRevealed={secretActions.isRevealed(req)}
        revealedValue={secretActions.getValue(req)}
        unmaskedValue={unmaskedValue}
        maskedDisplay={maskedDisplay}
        valueTestId={`${testIdPrefix}-${id}-${field}`}
        revealTestId={`reveal-${testIdPrefix}-${id}-${field}`}
        copyTestId={`copy-${testIdPrefix}-${id}-${field}`}
        revealBusy={secretActions.isRevealBusy(req)}
        copyBusy={secretActions.isCopyBusy(req)}
        copiedSecondsLeft={secretActions.copiedSecondsLeftFor(req)}
        revealedSecondsLeft={secretActions.revealedSecondsLeftFor(req)}
        onToggleReveal={() => void secretActions.toggleReveal(req)}
        onCopy={() => void secretActions.copySecret(req)}
      />
    );
  };

  const screenTestId =
    mode === "cards"
      ? "credit-cards-screen"
      : mode === "cash"
        ? "bank-accounts-screen"
        : "cards-cash-screen";
  const headerTitle =
    mode === "cards"
      ? t("cc-cards-title")
      : mode === "cash"
        ? t("cc-bank-title")
        : t("cc-title");
  const headerSubtitle =
    mode === "cards"
      ? t("cc-cards-subtitle")
      : mode === "cash"
        ? t("cc-bank-subtitle")
        : t("cc-subtitle");

  function renderCardExtrasForm(row: CardRowDto) {
    const acc = row.account;
    const draft = cardDrafts[acc.id] ?? cardRowToDraft(row);
    const busy = busyCardId === acc.id;
    return (
      <LedgerWriteForm
        ref={activeCardFormRef}
        className="inv-detail-editor"
        onSubmit={(e) => void handleSaveCardExtras(e, row)}
        onKeyDown={(e) => handleCardFormKeyDown(e, row)}
        data-testid={`card-extras-form-${acc.id}`}
      >
        <div className="field-group">
          <label htmlFor={`card-net-${acc.id}`}>{t("cc-card-network")}</label>
          <input
            id={`card-net-${acc.id}`}
            type="text"
            value={draft.network}
            onChange={(e) => updateCardDraft(acc.id, { network: e.target.value })}
          />
        </div>
        <div className="field-group">
          <label htmlFor={`card-prod-${acc.id}`}>{t("cc-card-product")}</label>
          <input
            id={`card-prod-${acc.id}`}
            type="text"
            value={draft.product}
            onChange={(e) => updateCardDraft(acc.id, { product: e.target.value })}
          />
        </div>
        <div className="field-group">
          <label htmlFor={`card-last4-${acc.id}`}>{t("col-last4")}</label>
          <input
            id={`card-last4-${acc.id}`}
            type="text"
            value={draft.last4}
            onChange={(e) => updateCardDraft(acc.id, { last4: e.target.value })}
          />
        </div>
        <div className="field-group">
          <label htmlFor={`card-af-due-${acc.id}`}>{t("cc-card-annual-fee-due")}</label>
          <DateInputWithToday
            id={`card-af-due-${acc.id}`}
            today={today}
            value={draft.annual_fee_due_on}
            onChange={(next) =>
              updateCardDraft(acc.id, { annual_fee_due_on: next })
            }
          />
        </div>
        <div className="field-group">
          <label htmlFor={`card-promo-apr-${acc.id}`}>
            {t("cc-card-promo-apr-ends")}
          </label>
          <DateInputWithToday
            id={`card-promo-apr-${acc.id}`}
            today={today}
            value={draft.promo_apr_ends_on}
            onChange={(next) =>
              updateCardDraft(acc.id, { promo_apr_ends_on: next })
            }
          />
        </div>

        <div className="field-group">
          <label htmlFor={`card-payoff-amt-${acc.id}`}>
            {t("cc-card-payoff-amount")}
          </label>
          <input
            id={`card-payoff-amt-${acc.id}`}
            type="text"
            value={draft.payoff_payment_amount}
            onChange={(e) =>
              updateCardDraft(acc.id, { payoff_payment_amount: e.target.value })
            }
          />
        </div>
        <div className="field-group">
          <label htmlFor={`card-payoff-cad-${acc.id}`}>
            {t("cc-card-payoff-cadence")}
          </label>
          <select
            id={`card-payoff-cad-${acc.id}`}
            value={draft.payoff_cadence}
            onChange={(e) =>
              updateCardDraft(acc.id, { payoff_cadence: e.target.value })
            }
          >
            <option value="">{t("lp-loan-linked-none")}</option>
            {CADENCES.map((c) => (
              <option key={c.code} value={c.code}>
                {t(c.labelKey)}
              </option>
            ))}
          </select>
        </div>
        <div className="field-group">
          <label htmlFor={`card-payoff-target-${acc.id}`}>
            {t("cc-card-payoff-target")}
          </label>
          <DateInputWithToday
            id={`card-payoff-target-${acc.id}`}
            today={today}
            value={draft.payoff_target_date}
            onChange={(next) =>
              updateCardDraft(acc.id, { payoff_target_date: next })
            }
          />
        </div>

        <div className="field-group">
          <label htmlFor={`card-bonus-status-${acc.id}`}>
            {t("cc-card-bonus-status")}
          </label>
          <select
            id={`card-bonus-status-${acc.id}`}
            value={draft.signup_bonus_status}
            onChange={(e) =>
              updateCardDraft(acc.id, { signup_bonus_status: e.target.value })
            }
          >
            {BONUS_STATUSES.map((s) => (
              <option key={s.code} value={s.code}>
                {t(s.labelKey)}
              </option>
            ))}
          </select>
        </div>
        <div className="field-group">
          <label htmlFor={`card-bonus-req-${acc.id}`}>
            {t("cc-card-bonus-spend-required")}
          </label>
          <input
            id={`card-bonus-req-${acc.id}`}
            type="text"
            value={draft.signup_bonus_spend_required}
            onChange={(e) =>
              updateCardDraft(acc.id, {
                signup_bonus_spend_required: e.target.value,
              })
            }
          />
        </div>
        <div className="field-group">
          <label htmlFor={`card-bonus-sofar-${acc.id}`}>
            {t("cc-card-bonus-spend-so-far")}
          </label>
          <input
            id={`card-bonus-sofar-${acc.id}`}
            type="text"
            value={draft.signup_bonus_spend_so_far}
            onChange={(e) =>
              updateCardDraft(acc.id, {
                signup_bonus_spend_so_far: e.target.value,
              })
            }
          />
        </div>
        <div className="field-group">
          <label htmlFor={`card-bonus-dl-${acc.id}`}>
            {t("cc-card-bonus-deadline")}
          </label>
          <DateInputWithToday
            id={`card-bonus-dl-${acc.id}`}
            today={today}
            value={draft.signup_bonus_deadline}
            onChange={(next) =>
              updateCardDraft(acc.id, { signup_bonus_deadline: next })
            }
          />
        </div>
        <div className="field-group">
          <label htmlFor={`card-bonus-rew-${acc.id}`}>
            {t("cc-card-bonus-reward")}
          </label>
          <input
            id={`card-bonus-rew-${acc.id}`}
            type="text"
            value={draft.signup_bonus_reward_text}
            onChange={(e) =>
              updateCardDraft(acc.id, { signup_bonus_reward_text: e.target.value })
            }
          />
        </div>

        <div className="field-group">
          <label htmlFor={`card-ap-kind-${acc.id}`}>{t("cc-card-autopay-kind")}</label>
          <select
            id={`card-ap-kind-${acc.id}`}
            value={draft.autopay_kind}
            onChange={(e) =>
              updateCardDraft(acc.id, { autopay_kind: e.target.value })
            }
          >
            <option value="">{t("lp-loan-linked-none")}</option>
            {AUTOPAY_MODES.map((m) => (
              <option key={m.code} value={m.code}>
                {t(m.labelKey)}
              </option>
            ))}
          </select>
        </div>
        <div className="field-group">
          <label htmlFor={`card-ap-day-${acc.id}`}>{t("cc-card-autopay-day")}</label>
          <input
            id={`card-ap-day-${acc.id}`}
            type="number"
            min={1}
            max={31}
            value={draft.autopay_day}
            onChange={(e) => updateCardDraft(acc.id, { autopay_day: e.target.value })}
          />
        </div>
        <div className="field-group">
          <label htmlFor={`card-payfrom-${acc.id}`}>{t("cc-card-pay-from")}</label>
          <select
            id={`card-payfrom-${acc.id}`}
            value={draft.pay_from_account_id}
            onChange={(e) =>
              updateCardDraft(acc.id, { pay_from_account_id: e.target.value })
            }
          >
            <option value="">{t("lp-loan-linked-none")}</option>
            {openAccounts
              .filter((a) => a.id !== acc.id)
              .map((a) => (
                <option key={a.id} value={String(a.id)}>
                  {a.name}
                </option>
              ))}
          </select>
        </div>
        {acc.kind === "debit_card" && (
          <div className="field-group">
            <label htmlFor={`card-debit-from-${acc.id}`}>
              {t("cc-card-debit-draws-from")}
            </label>
            <select
              id={`card-debit-from-${acc.id}`}
              value={draft.debit_draws_from_account_id}
              onChange={(e) =>
                updateCardDraft(acc.id, {
                  debit_draws_from_account_id: e.target.value,
                })
              }
            >
              <option value="">{t("lp-loan-linked-none")}</option>
              {openAccounts
                .filter((a) => a.id !== acc.id)
                .map((a) => (
                  <option key={a.id} value={String(a.id)}>
                    {a.name}
                  </option>
                ))}
            </select>
          </div>
        )}

        <div className="field-group">
          <label htmlFor={`card-in-num-${acc.id}`}>{t("cc-input-full-number")}</label>
          <PasswordInput
            id={`card-in-num-${acc.id}`}
            showCapsLock={false}
            inputClassName="mono-num"
            autoComplete="off"
            lockEpoch={lockEpoch}
            value={draft.full_number}
            onChange={(next) =>
              updateCardDraft(acc.id, { full_number: next, clear_full_number: false })
            }
          />
          {row.has_full_number && (
            <label className="checkbox-row">
              <input
                type="checkbox"
                checked={draft.clear_full_number}
                onChange={(e) =>
                  updateCardDraft(acc.id, { clear_full_number: e.target.checked })
                }
              />
              <span>{t("cc-clear-full-number")}</span>
            </label>
          )}
        </div>
        <div className="field-group">
          <label htmlFor={`card-in-exp-${acc.id}`}>{t("cc-input-expiration")}</label>
          <PasswordInput
            id={`card-in-exp-${acc.id}`}
            showCapsLock={false}
            inputClassName="mono-num"
            autoComplete="off"
            lockEpoch={lockEpoch}
            value={draft.expiration}
            onChange={(next) => updateCardDraft(acc.id, { expiration: next })}
          />
          {row.has_expiration && (
            <label className="checkbox-row">
              <input
                type="checkbox"
                checked={draft.clear_expiration}
                onChange={(e) =>
                  updateCardDraft(acc.id, { clear_expiration: e.target.checked })
                }
              />
              <span>{t("cc-clear-expiration")}</span>
            </label>
          )}
        </div>
        <div className="field-group">
          <label htmlFor={`card-in-cvv-${acc.id}`}>{t("cc-input-cvv")}</label>
          <PasswordInput
            id={`card-in-cvv-${acc.id}`}
            showCapsLock={false}
            inputClassName="mono-num"
            inputMode="numeric"
            autoComplete="off"
            lockEpoch={lockEpoch}
            value={draft.cvv}
            onChange={(next) => updateCardDraft(acc.id, { cvv: next })}
          />
          {row.has_cvv && (
            <label className="checkbox-row">
              <input
                type="checkbox"
                checked={draft.clear_cvv}
                onChange={(e) =>
                  updateCardDraft(acc.id, { clear_cvv: e.target.checked })
                }
              />
              <span>{t("cc-clear-cvv")}</span>
            </label>
          )}
        </div>
        <div className="field-group">
          <label htmlFor={`card-in-pin-${acc.id}`}>{t("cc-input-pin")}</label>
          <PasswordInput
            id={`card-in-pin-${acc.id}`}
            showCapsLock={false}
            inputClassName="mono-num"
            inputMode="numeric"
            autoComplete="off"
            lockEpoch={lockEpoch}
            value={draft.pin}
            onChange={(next) => updateCardDraft(acc.id, { pin: next })}
          />
          {row.has_pin && (
            <label className="checkbox-row">
              <input
                type="checkbox"
                checked={draft.clear_pin}
                onChange={(e) =>
                  updateCardDraft(acc.id, { clear_pin: e.target.checked })
                }
              />
              <span>{t("cc-clear-pin")}</span>
            </label>
          )}
        </div>

        <div
          className="inline-edit-sticky-footer"
          data-testid={`card-extras-footer-${acc.id}`}
        >
          <span
            className="inline-edit-shortcut-hint"
            title={t("editor-save-cancel-hint", { save: formatShortcut("Mod+Enter") })}
          >
            {t("editor-save-cancel-hint", { save: formatShortcut("Mod+Enter") })}
          </span>
          <div className="btn-row">
            <button
              type="button"
              className="btn-subtle"
              disabled={busy}
              data-testid={`card-cancel-extras-btn-${acc.id}`}
              onClick={() => cancelCardEditor(row)}
            >
              {t("extras-edit-cancel")}
            </button>
            <LedgerWriteButton
              type="submit"
              className="btn-primary"
              disabled={busy || readOnly}
              data-testid={`card-save-extras-btn-${acc.id}`}
            >
              {t("cc-card-save-extras")}
            </LedgerWriteButton>
          </div>
        </div>
      </LedgerWriteForm>
    );
  }

  function renderCashExtrasForm(row: CashAccountRowDto) {
    const acc = row.account;
    const draft = cashDrafts[acc.id] ?? cashRowToDraft(row);
    const busy = busyCashId === acc.id;
    return (
      <LedgerWriteForm
        ref={activeCashFormRef}
        className="inv-detail-editor"
        onSubmit={(e) => void handleSaveCashExtras(e, row)}
        onKeyDown={(e) => handleCashFormKeyDown(e, row)}
        data-testid={`cash-extras-form-${acc.id}`}
      >
        <div className="field-group">
          <label htmlFor={`cash-apy-in-${acc.id}`}>{t("cc-cash-apy")}</label>
          <input
            id={`cash-apy-in-${acc.id}`}
            type="text"
            placeholder="4.25"
            value={draft.apy_percent}
            onChange={(e) =>
              updateCashDraft(acc.id, { apy_percent: e.target.value })
            }
          />
        </div>
        <div className="field-group">
          <label htmlFor={`cash-routing-in-${acc.id}`}>{t("cc-cash-routing")}</label>
          <input
            id={`cash-routing-in-${acc.id}`}
            type="text"
            value={draft.routing_number}
            onChange={(e) =>
              updateCashDraft(acc.id, { routing_number: e.target.value })
            }
          />
        </div>
        <div className="field-group">
          <label htmlFor={`cash-last4-in-${acc.id}`}>{t("col-last4")}</label>
          <input
            id={`cash-last4-in-${acc.id}`}
            type="text"
            value={draft.last4}
            onChange={(e) => updateCashDraft(acc.id, { last4: e.target.value })}
          />
        </div>
        <div className="field-group">
          <label htmlFor={`cash-minbal-in-${acc.id}`}>
            {t("cc-cash-min-balance-waive")}
          </label>
          <input
            id={`cash-minbal-in-${acc.id}`}
            type="text"
            value={draft.min_balance_waive_fee}
            onChange={(e) =>
              updateCashDraft(acc.id, { min_balance_waive_fee: e.target.value })
            }
          />
        </div>
        <div className="field-group">
          <label htmlFor={`cash-fee-in-${acc.id}`}>{t("cc-cash-monthly-fee")}</label>
          <input
            id={`cash-fee-in-${acc.id}`}
            type="text"
            value={draft.monthly_fee}
            onChange={(e) =>
              updateCashDraft(acc.id, { monthly_fee: e.target.value })
            }
          />
        </div>
        <div className="field-group">
          <label htmlFor={`cash-waive-in-${acc.id}`}>
            {t("cc-cash-fee-waived-when")}
          </label>
          <input
            id={`cash-waive-in-${acc.id}`}
            type="text"
            value={draft.fee_waived_when}
            onChange={(e) =>
              updateCashDraft(acc.id, { fee_waived_when: e.target.value })
            }
          />
        </div>
        <div className="field-group">
          <label htmlFor={`cash-dd-in-${acc.id}`}>{t("cc-cash-direct-deposit")}</label>
          <input
            id={`cash-dd-in-${acc.id}`}
            type="text"
            value={draft.direct_deposit_req}
            onChange={(e) =>
              updateCashDraft(acc.id, { direct_deposit_req: e.target.value })
            }
          />
        </div>
        <div className="field-group">
          <label htmlFor={`cash-od-in-${acc.id}`}>{t("cc-cash-overdraft-limit")}</label>
          <input
            id={`cash-od-in-${acc.id}`}
            type="text"
            value={draft.overdraft_limit}
            onChange={(e) =>
              updateCashDraft(acc.id, { overdraft_limit: e.target.value })
            }
          />
        </div>
        <div className="field-group">
          <label htmlFor={`cash-promo-in-${acc.id}`}>{t("cc-cash-promo-text")}</label>
          <input
            id={`cash-promo-in-${acc.id}`}
            type="text"
            value={draft.promo_text}
            onChange={(e) =>
              updateCashDraft(acc.id, { promo_text: e.target.value })
            }
          />
        </div>
        <div className="field-group">
          <label htmlFor={`cash-promo-end-in-${acc.id}`}>
            {t("cc-cash-promo-ends")}
          </label>
          <DateInputWithToday
            id={`cash-promo-end-in-${acc.id}`}
            today={today}
            value={draft.promo_ends_on}
            onChange={(next) =>
              updateCashDraft(acc.id, { promo_ends_on: next })
            }
          />
        </div>
        <div className="field-group">
          <label htmlFor={`cash-atm-in-${acc.id}`}>{t("cc-cash-atm-rebate")}</label>
          <input
            id={`cash-atm-in-${acc.id}`}
            type="text"
            value={draft.atm_rebate}
            onChange={(e) =>
              updateCashDraft(acc.id, { atm_rebate: e.target.value })
            }
          />
        </div>
        <div className="field-group">
          <label htmlFor={`cash-acctnum-in-${acc.id}`}>
            {t("cc-cash-account-number-input")}
          </label>
          <PasswordInput
            id={`cash-acctnum-in-${acc.id}`}
            showCapsLock={false}
            inputClassName="mono-num"
            autoComplete="off"
            lockEpoch={lockEpoch}
            value={draft.account_number}
            onChange={(next) =>
              updateCashDraft(acc.id, {
                account_number: next,
                clear_account_number: false,
              })
            }
          />
          {row.has_account_number && (
            <label className="checkbox-row">
              <input
                type="checkbox"
                checked={draft.clear_account_number}
                onChange={(e) =>
                  updateCashDraft(acc.id, { clear_account_number: e.target.checked })
                }
              />
              <span>{t("cc-cash-account-number-clear")}</span>
            </label>
          )}
        </div>
        <div className="field-group">
          <label htmlFor={`cash-mbrnum-in-${acc.id}`}>
            {t("cc-cash-member-number-input")}
          </label>
          <PasswordInput
            id={`cash-mbrnum-in-${acc.id}`}
            showCapsLock={false}
            inputClassName="mono-num"
            autoComplete="off"
            lockEpoch={lockEpoch}
            value={draft.member_number}
            onChange={(next) =>
              updateCashDraft(acc.id, { member_number: next })
            }
          />
          {row.has_member_number && (
            <label className="checkbox-row">
              <input
                type="checkbox"
                checked={draft.clear_member_number}
                onChange={(e) =>
                  updateCashDraft(acc.id, { clear_member_number: e.target.checked })
                }
              />
              <span>{t("cc-cash-member-number-clear")}</span>
            </label>
          )}
        </div>

        <div
          className="inline-edit-sticky-footer"
          data-testid={`cash-extras-footer-${acc.id}`}
        >
          <span
            className="inline-edit-shortcut-hint"
            title={t("editor-save-cancel-hint", { save: formatShortcut("Mod+Enter") })}
          >
            {t("editor-save-cancel-hint", { save: formatShortcut("Mod+Enter") })}
          </span>
          <div className="btn-row">
            <button
              type="button"
              className="btn-subtle"
              disabled={busy}
              data-testid={`cash-cancel-extras-btn-${acc.id}`}
              onClick={() => cancelCashEditor(row)}
            >
              {t("extras-edit-cancel")}
            </button>
            <LedgerWriteButton
              type="submit"
              className="btn-primary"
              disabled={busy || readOnly}
              data-testid={`cash-save-extras-btn-${acc.id}`}
            >
              {t("cc-cash-save-extras")}
            </LedgerWriteButton>
          </div>
        </div>
      </LedgerWriteForm>
    );
  }

  function renderSheetEditorHeader(account: AccountRowDto, badgeTestId: string, cancel: () => void) {
    return (
      <div className="inv-card-header">
        <strong>{account.name}</strong>
        {isClosedOnDate(account.closed_on, today) && (
          <ClosedBadge closedOn={account.closed_on} testId={badgeTestId} />
        )}
        <div className="btn-row">
          <button type="button" className="btn-sm" onClick={() => onSelectRow(account)}>
            {t("register-inspect-row")}
          </button>
          <button type="button" className="btn-sm" aria-expanded="true" onClick={cancel}>
            {t("extras-edit-cancel")}
          </button>
        </div>
      </div>
    );
  }

  const editingCardRow = editingCardId !== null && displayedCards.find((row) => row.account.id === editingCardId);
  const editingCashRow = editingCashId !== null && displayedCash.find((row) => row.account.id === editingCashId);

  useReportGlobalPersonCounts(activeTab === "cards" ? cardsBeforePersonFilter.length : cashBeforePersonFilter.length,
    activeTab === "cards" ? cardsCountsByPerson : cashCountsByPerson);

  return (
    <section className="screen-shell screen-shell--fixed" data-testid={screenTestId}>
      <ScreenHeader
        collapsible
        compactSummary={
          <>
            <span className="tag-badge">{t(`status-filter-${activeTab === "cards" ? effectiveCardsStatus : effectiveCashStatus}`)}</span>
            {selectedPersonId !== null && <span className="tag-badge">{selectedPersonName}</span>}
            <span className="tag-badge">{t("register-row-count", { count: activeTab === "cards" ? displayedCards.length : displayedCash.length })}</span>
            <HeaderSummaryAmount
              label={t(activeTab === "cards" ? "cards-kpi-debt" : "bank-kpi-total")}
              getMinor={() => activeTab === "cards"
                ? computeCreditCardsKpiMetrics(
                    displayedCards, visibleCardSignupBonuses, reportingCurrency, today, reportingScale,
                  ).totalDebtMinor
                : computeBankAccountsKpiMetrics(displayedCash, reportingCurrency, reportingScale).totalCashMinor}
              currency={reportingCurrency}
              scale={reportingScale}
              maskAmounts={maskAmounts}
            />
          </>
        }
        title={headerTitle}
        subtitle={headerSubtitle}
        actions={
          <div className="row-wrap">
            {mode == null && (
              <TabBar
                ariaLabel={t("cc-title")}
                activeTab={activeTab}
                tabs={[
                  { id: "cards" as const, label: t("cc-tab-cards"), count: displayedCards.length },
                  { id: "cash" as const, label: t("cc-tab-cash"), count: displayedCash.length },
                ]}
                onSelect={setTab}
              />
            )}
            {onChangeViewMode && (
              <ViewModeToggle
                mode={viewMode}
                onChange={onChangeViewMode}
                testId={
                  activeTab === "cards" ? "credit-cards-view-mode" : "bank-accounts-view-mode"
                }
              />
            )}
          </div>
        }
      />

      <StatusBanner banner={banner} onDismiss={() => setBanner(null)} testId="cc-banner" />

      {activeTab === "cards" ? (
        <>
          <CollapsibleHeaderSection>
            <div className="screen-filter-bar">
              <StatusFilterBar
                value={effectiveCardsStatus}
                onChange={handleCardsStatusChange}
                counts={cardsStatusCounts}
                testId="cards-status-filter"
              />
              {onToggleShowZeroBalances && (
                <HideZeroToggleChip
                  showZeroBalances={showZeroBalances}
                  onToggle={onToggleShowZeroBalances}
                  hiddenZeroCount={hiddenZeroCardsCount}
                  testId="cards-hide-zero-chip"
                />
              )}
              {!globalPersonFilter?.hideLocalPersonFilter && activePeople.length > 0 && (
                <PersonFilterBar
                  people={activePeople}
                  selectedPersonId={selectedPersonId}
                  allLabel={t("register-person-all")}
                  ariaLabel={t("nav-people")}
                  toggleOffOnReselect={true}
                  chipDataAttr="person"
                  testId="cards-person-filter"
                  totalCount={cardsBeforePersonFilter.length}
                  countsByPersonId={cardsCountsByPerson}
                  onSelectPerson={setSelectedPersonId}
                />
              )}
              <span className="tag-badge" data-testid="cards-row-count">
                {t("register-row-count", { count: displayedCards.length })}
              </span>
            </div>

            <CreditCardsFilterBar
              rows={cardsAfterPersonFilter}
              signupBonuses={signupBonuses}
              filteredCount={displayedCards.length}
              quickFilter={cardQuickFilter}
              onQuickFilterChange={handleCardQuickFilterChange}
              networkKey={cardNetworkFilter}
              onNetworkKeyChange={handleCardNetworkFilterChange}
              onClearFilters={handleClearCardFilters}
            />

            <CreditCardsKpiStrip
              rows={displayedCards}
              signupBonuses={visibleCardSignupBonuses}
              reportingCurrency={reportingCurrency}
              reportingScale={reportingScale}
              today={today}
              maskAmounts={maskAmounts}
            />
          </CollapsibleHeaderSection>

          {selectedPersonId !== null &&
          cardsAfterPersonFilter.length === 0 &&
          cardsBeforePersonFilter.length > 0 ? (
            <EmptyState
              variant="filtered"
              testId="cards-cash-person-empty"
              message={t("cards-cash-no-person-matches", { person: selectedPersonName })}
              actionLabel={t("cards-cash-show-everyone")}
              onAction={() => setSelectedPersonId(null)}
              actionTestId="cards-cash-clear-person-filter"
            />
          ) : hasActiveCardFilters &&
          displayedCards.length === 0 &&
          cardsAfterPersonFilter.length > 0 ? (
            <EmptyState
              variant="filtered"
              testId="cards-filter-empty"
              message={t("cards-filter-empty")}
              actionLabel={t("cards-filter-clear")}
              onAction={handleClearCardFilters}
              actionTestId="cards-filter-empty-clear"
            />
          ) : viewMode === "spreadsheet" ? (
            <div className="nw-scroll" data-testid="cards-spreadsheet-wrap">
              {editingCardRow && (
                <article
                  key={editingCardRow.account.id}
                  className="inv-card inline-edit-form-highlight"
                  data-testid={`card-sheet-extras-editor-${editingCardRow.account.id}`}
                  data-editing="true"
                >
                  {renderSheetEditorHeader(
                    editingCardRow.account,
                    `card-closed-badge-${editingCardRow.account.id}`,
                    () => cancelCardEditor(editingCardRow),
                  )}
                  {renderCardExtrasForm(editingCardRow)}
                </article>
              )}
              <CreditCardsSpreadsheet
                onOpenLogin={handleOpenLogin}
                onUpdateLoginUrl={(row, nextUrl) =>
                  saveInlineAccountLoginUrl({ client, onDataUpdated, onLockedError }, row, nextUrl)
                }
                client={client}
                rows={displayedCards}
                emptyMessage={cardsView.rows.length === 0 ? t("cc-cards-empty") : undefined}
                signupBonuses={visibleCardSignupBonuses}
                today={today}
                lockEpoch={lockEpoch}
                reportingCurrency={reportingCurrency}
                reportingScale={reportingScale}
                maskAmounts={maskAmounts}
                enterAdvancesRow={enterAdvancesRow}
                showZeroBalances={showZeroBalances}
                onDataUpdated={onDataUpdated}
                onLockedError={onLockedError}
                onBanner={setBanner}
                onSelectRow={onSelectRow}
                onEditCard={openCardEditor}
                secretActions={secretActions}
              />
            </div>
          ) : (
          <div className="nw-scroll" data-testid="cards-list">
            {displayedCards.length === 0 ? (
              <EmptyState
                variant={effectiveCardsStatus === "closed" ? "filtered" : "default"}
                message={
                  effectiveCardsStatus === "closed"
                    ? t("status-filter-empty-closed")
                    : t("cc-cards-empty")
                }
                actionLabel={
                  effectiveCardsStatus === "closed"
                    ? t("sub-filter-show-all")
                    : !readOnly && onAddAccount
                      ? t("nav-add-account")
                      : undefined
                }
                onAction={
                  effectiveCardsStatus === "closed"
                    ? () => handleCardsStatusChange("all")
                    : !readOnly
                      ? onAddAccount
                      : undefined
                }
              />
            ) : (
              displayedCards.map((row) => {
                const acc = row.account;
                const isClosed = isClosedOnDate(acc.closed_on, today);
                const accScale = acc.currency_scale ?? defaultCurrencyScale(acc.currency);
                const cardUtilBps = computeCardUtilizationBps(
                  acc.balance_minor,
                  acc.credit_limit_minor,
                );
                const priors = priorDrafts[acc.id] ?? [];
                const authIds = authUserDrafts[acc.id] ?? [];
                const rewards = rewardDrafts[acc.id] ?? [];
                const busy = busyCardId === acc.id;
                const isEditingCard = editingCardId === acc.id;
                const accent = acc.is_joint
                  ? "var(--color-joint-accent)"
                  : (acc.primary_owner_color ?? "var(--color-joint-accent)");
                const cardStyle = { "--row-owner-accent": accent } as CSSProperties;
                const urgentDays = row.signup_bonus_days_left ?? 0;

                return (
                  <article
                    key={acc.id}
                    className={[
                      isClosed ? "inv-card inv-card--closed" : "inv-card",
                      isEditingCard ? "inline-edit-form-highlight" : "",
                    ]
                      .filter(Boolean)
                      .join(" ")}
                    style={cardStyle}
                    data-testid={`card-row-${acc.id}`}
                    data-editing={isEditingCard ? "true" : "false"}
                    data-signup-bonus-urgent={row.signup_bonus_urgent ? "true" : "false"}
                    onContextMenu={(e) =>
                      openContextMenu(
                        e,
                        buildAccountContextMenuEntries({
                          account: acc,
                          today,
                          maskAmounts,
                          formatMoney,
                          t,
                          onConfirmUnchanged: () => confirmInlineAccountUnchanged(accountCtx, acc),
                          onClearBalance: () => saveInlineAccountBalance(accountCtx, acc, null),
                          onOpenDetails: () => onSelectRow(acc),
                          onOpenLogin: (url) => openInlineLoginUrl(accountCtx, url),
                          onCloseAccount: () => closeInlineAccount(accountCtx, acc),
                          onReopenAccount: () => reopenInlineAccount(accountCtx, acc),
                        }),
                      )
                    }
                  >
                    <div className="inv-card-header">
                      <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
                        <span
                          className="owner-dot"
                          style={{ background: accent }}
                          aria-hidden="true"
                        />
                        <strong>{acc.name}</strong>
                        <span className="tag-badge">{localizeKind(acc.kind, t)}</span>
                        {isClosed && (
                          <ClosedBadge
                            closedOn={acc.closed_on}
                            testId={`card-closed-badge-${acc.id}`}
                          />
                        )}
                        {row.network && <span className="tag-badge">{row.network}</span>}
                        {row.product && <span className="tag-badge">{row.product}</span>}
                        <Last4CopyPill
                          last4={acc.last4}
                          fullNumber={row.full_number ?? acc.account_number}
                          cardAccountId={acc.id}
                          client={client}
                          privacyMode={maskAmounts}
                          accountName={acc.name}
                          lockEpoch={lockEpoch}
                          testId={`card-last4-pill-${acc.id}`}
                        />
                        {acc.is_joint && (
                          <span className="tag-badge tag-badge--joint">{t("badge-joint")}</span>
                        )}
                        <span className="field-hint">{acc.owner_names.join(", ")}</span>
                        <StalenessBadge staleness={acc.staleness} />
                        <CardAutopayBadge
                          card={row}
                          today={today}
                          testId={`card-autopay-badge-${acc.id}`}
                        />
                        {row.signup_bonus_urgent && (
                          <span
                            className="status-badge status-badge--stale"
                            data-testid={`card-bonus-urgent-${acc.id}`}
                          >
                            <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
                              <polygon points="5,1 9,9 1,9" fill="currentColor" />
                            </svg>
                            <span>
                              {urgentDays === 0
                                ? t("cc-bonus-urgent-today")
                                : t("cc-bonus-urgent-badge", { days: urgentDays })}
                            </span>
                          </span>
                        )}
                      </div>
                      <div className="btn-row">
                        <LedgerWriteButton
                          type="button"
                          className="btn-sm"
                          disabled={readOnly}
                          aria-expanded={isEditingCard}
                          data-testid={`card-edit-extras-btn-${acc.id}`}
                          onClick={() =>
                            isEditingCard ? cancelCardEditor(row) : openCardEditor(row)
                          }
                        >
                          {isEditingCard ? t("extras-edit-cancel") : t("cc-card-edit-extras")}
                        </LedgerWriteButton>
                        <button
                          type="button"
                          className="btn-sm"
                          onClick={() => onSelectRow(acc)}
                        >
                          {t("register-inspect-row")}
                        </button>
                      </div>
                    </div>

                    {row.signup_bonus_urgent && (
                      <StatusBanner
                        banner={{
                          kind: "warning",
                          text:
                            urgentDays === 0
                              ? t("cc-bonus-urgent-today")
                              : t("cc-bonus-urgent-badge", { days: urgentDays }),
                        }}
                        role="alert"
                        testId={`card-bonus-urgent-banner-${acc.id}`}
                      >
                        <div className="banner-inline-row">
                          <strong>
                            {urgentDays === 0
                              ? t("cc-bonus-urgent-today")
                              : t("cc-bonus-urgent-badge", { days: urgentDays })}
                          </strong>
                          {row.signup_bonus_deadline && (
                            <span>
                              {t("cc-bonus-deadline-label", {
                                date: formatDate(row.signup_bonus_deadline),
                              })}
                            </span>
                          )}
                          {(row.signup_bonus_spend_required_minor != null ||
                            row.signup_bonus_spend_so_far_minor != null) && (
                            <MaskedValue
                              value={t("cc-bonus-progress", {
                                soFar: formatMoney(
                                  row.signup_bonus_spend_so_far_minor ?? "0",
                                  acc.currency,
                                  accScale,
                                ),
                                required: formatMoney(
                                  row.signup_bonus_spend_required_minor ?? "0",
                                  acc.currency,
                                  accScale,
                                ),
                              })}
                              masked={maskAmounts}
                              className="mono-num"
                              testId={`card-bonus-urgent-progress-${acc.id}`}
                            />
                          )}
                          {row.signup_bonus_reward_text && (
                            <MaskedValue
                              value={t("cc-bonus-reward-label", {
                                reward: row.signup_bonus_reward_text,
                              })}
                              masked={maskAmounts}
                            />
                          )}
                        </div>
                      </StatusBanner>
                    )}

                    <div className="inv-amounts-row">
                      <div>
                        <div className="metric-label">{t("col-balance")}</div>
                        {acc.balance_minor != null ? (
                          <MaskedMoneyValue
                            as="div"
                            valueMinor={acc.balance_minor}
                            currency={acc.currency}
                            scale={accScale}
                            maskAmounts={maskAmounts}
                            className="mono-num text-strong"
                          />
                        ) : (
                          <div className="mono-num text-strong">{t("balance-unknown-dash")}</div>
                        )}
                      </div>
                      {acc.credit_limit_minor != null && (
                        <div>
                          <div className="metric-label">{t("col-credit-limit")}</div>
                          <MaskedMoneyValue
                            as="div"
                            valueMinor={acc.credit_limit_minor}
                            currency={acc.currency}
                            scale={accScale}
                            maskAmounts={maskAmounts}
                          />
                        </div>
                      )}
                      {cardUtilBps !== null && (
                        <div className="inv-amount-util">
                          <div className="metric-label">{t("col-utilization")}</div>
                          <CreditCardUtilizationBar
                            balanceMinor={acc.balance_minor}
                            creditLimitMinor={acc.credit_limit_minor}
                            cardName={acc.name}
                            maskAmounts={maskAmounts}
                            showDashWhenUnavailable={false}
                            testId={`card-util-bar-${acc.id}`}
                          />
                        </div>
                      )}
                      {acc.due_day != null && (
                        <div>
                          <div className="metric-label">{t("col-due-day")}</div>
                          <div className="due-day-metric-value">
                            <span className="mono-num">{formatInteger(locale, acc.due_day)}</span>
                            <CardDueCountdownPill
                              dueDay={acc.due_day}
                              today={today}
                              closed={isClosed}
                              testId={`card-due-countdown-${acc.id}`}
                            />
                          </div>
                        </div>
                      )}
                      {acc.statement_close_day != null && (
                        <div>
                          <div className="metric-label">{t("col-close-day")}</div>
                          <div className="due-day-metric-value">
                            <span className="mono-num">
                              {formatInteger(locale, acc.statement_close_day)}
                            </span>
                            <CardStatementClosePill
                              closeDay={acc.statement_close_day}
                              today={today}
                              closed={isClosed}
                              testId={`card-close-pill-${acc.id}`}
                            />
                          </div>
                        </div>
                      )}
                      {(acc.annual_fee_minor != null || row.annual_fee_due_on) && (
                        <div>
                          <div className="metric-label">{t("col-annual-fee")}</div>
                          <div className="annual-fee-metric-value">
                            <span className="mono-num">
                              {acc.annual_fee_minor != null ? (
                                <MaskedMoneyValue
                                  valueMinor={acc.annual_fee_minor}
                                  currency={acc.currency}
                                  scale={accScale}
                                  maskAmounts={maskAmounts}
                                />
                              ) : (
                                t("balance-unknown-dash")
                              )}
                              {row.annual_fee_due_on ? ` (${formatDate(row.annual_fee_due_on)})` : ""}
                            </span>
                            <AnnualFeeCountdownPill
                              annualFeeDueOn={row.annual_fee_due_on}
                              today={today}
                              closed={isClosed}
                              testId={`card-af-countdown-${acc.id}`}
                            />
                          </div>
                        </div>
                      )}
                      <div>
                        <div className="metric-label">{t("cc-card-bonus-status")}</div>
                        <div data-testid={`card-bonus-status-${acc.id}`}>
                          {localizeBonusStatus(row.signup_bonus_status)}
                        </div>
                      </div>
                      {row.loyalty_program_id != null && row.loyalty_program_name && (
                        <div data-testid={`card-loyalty-cell-${acc.id}`}>
                          <label
                            className="metric-label"
                            htmlFor={`card-loy-in-${acc.id}`}
                          >
                            {t("cc-card-loyalty-label", {
                              program: row.loyalty_program_name,
                              unit: row.loyalty_program_unit ?? "",
                            })}
                          </label>
                          <div className="quotes-form-inline">
                            <LedgerWriteInput
                              id={`card-loy-in-${acc.id}`}
                              type="text"
                              inputMode="numeric"
                              className={maskAmounts ? "mono-num amount-masked" : "mono-num"}
                              style={{ width: "120px" }}
                              data-testid={`card-loyalty-input-${acc.id}`}
                              placeholder={
                                noPeekInput.isHidden(`card-loy-${acc.id}`)
                                  ? "••••"
                                  : t("loy-prog-balance-unknown")
                              }
                              value={
                                noPeekInput.isHidden(`card-loy-${acc.id}`)
                                  ? ""
                                  : (cardLoyaltyDrafts[acc.id] ?? "")
                              }
                              onChange={(e) => {
                                noPeekInput.markEdited(`card-loy-${acc.id}`);
                                setCardLoyaltyDrafts((prev) => ({
                                  ...prev,
                                  [acc.id]: e.target.value,
                                }));
                              }}
                            />
                            <LedgerWriteButton
                              type="button"
                              className="btn-sm btn-primary"
                              disabled={busy}
                              onClick={() => void handleSaveCardLoyaltyPoints(row)}
                            >
                              {t("cc-card-loyalty-save")}
                            </LedgerWriteButton>
                          </div>
                          {row.loyalty_points_balance != null ? (
                            <MaskedValue
                              as="div"
                              value={formatInteger(locale, row.loyalty_points_balance)}
                              masked={maskAmounts}
                              className="field-hint mono-num"
                              testId={`card-loyalty-val-${acc.id}`}
                            />
                          ) : (
                            <div className="field-hint mono-num" data-testid={`card-loyalty-val-${acc.id}`}>
                              {t("loy-prog-balance-unknown")}
                            </div>
                          )}
                        </div>
                      )}
                    </div>

                    <AccountNotesBox
                      collapsible
                      summaryTestId={`card-notes-snippet-${acc.id}`}
                      client={client}
                      account={acc}
                      lockEpoch={lockEpoch}
                      onDataUpdated={onDataUpdated}
                      onLockedError={onLockedError}
                      onBanner={setBanner}
                    />

                    <SignupBonusPanel
                      client={client}
                      account={acc}
                      bonuses={visibleCardSignupBonuses}
                      today={today}
                      maskAmounts={maskAmounts}
                      lockEpoch={lockEpoch}
                      onDataUpdated={onDataUpdated}
                      onLockedError={onLockedError}
                      onBanner={setBanner}
                    />

                    <div className="secret-box" data-testid={`card-secrets-${acc.id}`}>
                      <strong>{t("cc-secrets-title")}</strong>
                      {renderSecretRow(
                        "card_extras",
                        acc.id,
                        "full_number",
                        "cc-secret-full-number",
                        row.has_full_number,
                        "card-secret",
                        !maskAmounts ? (row.full_number ?? acc.account_number ?? null) : null,
                        maskAmounts && acc.last4?.trim() ? `••••${acc.last4.trim()}` : undefined,
                      )}
                      {renderSecretRow(
                        "card_extras",
                        acc.id,
                        "expiration",
                        "cc-secret-expiration",
                        row.has_expiration,
                        "card-secret",
                      )}
                      {renderSecretRow(
                        "card_extras",
                        acc.id,
                        "cvv",
                        "cc-secret-cvv",
                        row.has_cvv,
                        "card-secret",
                      )}
                      {renderSecretRow(
                        "card_extras",
                        acc.id,
                        "pin",
                        "cc-secret-pin",
                        row.has_pin,
                        "card-secret",
                      )}
                    </div>

                    {isEditingCard && renderCardExtrasForm(row)}

                    {/* Prior products */}
                    <div className="inv-detail-editor" data-testid={`card-priors-${acc.id}`}>
                      <div style={{ width: "100%", display: "flex", flexDirection: "column", gap: "8px" }}>
                        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "8px" }}>
                          <strong>{t("cc-prior-products-title")}</strong>
                          <div className="btn-row">
                            <LedgerWriteButton
                              type="button"
                              className="btn-sm"
                              onClick={() =>
                                setPriorDrafts((prev) => ({
                                  ...prev,
                                  [acc.id]: [
                                    ...(prev[acc.id] ?? []),
                                    { changed_on: today, prior_name: "" },
                                  ],
                                }))
                              }
                            >
                              {t("cc-prior-add")}
                            </LedgerWriteButton>
                            <LedgerWriteButton
                              type="button"
                              className="btn-sm btn-primary"
                              disabled={busy}
                              onClick={() => void handleSavePriorProducts(row)}
                            >
                              {t("cc-prior-save")}
                            </LedgerWriteButton>
                          </div>
                        </div>
                        {priors.length === 0 ? (
                          <span className="field-hint">{t("cc-prior-products-empty")}</span>
                        ) : (
                          priors.map((item, idx) => (
                            <div key={idx} className="quotes-form-inline">
                              <DateInputWithToday
                                today={today}
                                disabled={readOnly}
                                ariaLabel={`${t("cc-prior-changed-on")} ${idx + 1}`}
                                value={item.changed_on}
                                onChange={(next) =>
                                  setPriorDrafts((prev) => ({
                                    ...prev,
                                    [acc.id]: (prev[acc.id] ?? []).map((p, i) =>
                                      i === idx ? { ...p, changed_on: next } : p,
                                    ),
                                  }))
                                }
                              />
                              <LedgerWriteInput
                                type="text"
                                aria-label={`${t("cc-prior-name")} ${idx + 1}`}
                                placeholder={t("cc-prior-name")}
                                value={item.prior_name}
                                onChange={(e) =>
                                  setPriorDrafts((prev) => ({
                                    ...prev,
                                    [acc.id]: (prev[acc.id] ?? []).map((p, i) =>
                                      i === idx ? { ...p, prior_name: e.target.value } : p,
                                    ),
                                  }))
                                }
                              />
                              <LedgerWriteButton
                                type="button"
                                className="btn-sm btn-subtle"
                                onClick={() =>
                                  setPriorDrafts((prev) => ({
                                    ...prev,
                                    [acc.id]: (prev[acc.id] ?? []).filter((_, i) => i !== idx),
                                  }))
                                }
                              >
                                {t("ret-beneficiary-remove")}
                              </LedgerWriteButton>
                            </div>
                          ))
                        )}
                      </div>
                    </div>

                    {/* Authorized users */}
                    <div className="inv-detail-editor" data-testid={`card-auth-users-${acc.id}`}>
                      <div style={{ width: "100%", display: "flex", flexDirection: "column", gap: "8px" }}>
                        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "8px" }}>
                          <strong>{t("cc-auth-users-title")}</strong>
                          <LedgerWriteButton
                            type="button"
                            className="btn-sm btn-primary"
                            disabled={busy}
                            onClick={() => void handleSaveAuthorizedUsers(row)}
                          >
                            {t("cc-auth-users-save")}
                          </LedgerWriteButton>
                        </div>
                        <div style={{ display: "flex", gap: "12px", flexWrap: "wrap" }}>
                          {activePeople.map((person) => {
                            const checked = authIds.includes(person.id);
                            return (
                              <label key={person.id} className="checkbox-row">
                                <LedgerWriteInput
                                  type="checkbox"
                                  checked={checked}
                                  onChange={(e) => {
                                    setAuthUserDrafts((prev) => {
                                      const cur = prev[acc.id] ?? [];
                                      const next = e.target.checked
                                        ? [...new Set([...cur, person.id])]
                                        : cur.filter((id) => id !== person.id);
                                      return { ...prev, [acc.id]: next };
                                    });
                                  }}
                                />
                                <span>{person.preferred_name}</span>
                              </label>
                            );
                          })}
                        </div>
                        <div className="field-hint" data-testid={`card-auth-users-summary-${acc.id}`}>
                          {row.authorized_users.length === 0
                            ? t("cc-auth-users-empty")
                            : row.authorized_users.map((u) => u.person_name).join(", ")}
                        </div>
                      </div>
                    </div>

                    {/* Reward rules */}
                    <div className="inv-detail-editor" data-testid={`card-rewards-${acc.id}`}>
                      <div style={{ width: "100%", display: "flex", flexDirection: "column", gap: "8px" }}>
                        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "8px" }}>
                          <strong>{t("cc-rewards-title")}</strong>
                          <div className="btn-row">
                            <LedgerWriteButton
                              type="button"
                              className="btn-sm"
                              onClick={() =>
                                setRewardDrafts((prev) => ({
                                  ...prev,
                                  [acc.id]: [
                                    ...(prev[acc.id] ?? []),
                                    { category: "", rate_percent: "", cap_amount: "", ends_on: "" },
                                  ],
                                }))
                              }
                            >
                              {t("cc-reward-add")}
                            </LedgerWriteButton>
                            <LedgerWriteButton
                              type="button"
                              className="btn-sm btn-primary"
                              disabled={busy}
                              onClick={() => void handleSaveRewardRules(row)}
                            >
                              {t("cc-reward-save")}
                            </LedgerWriteButton>
                          </div>
                        </div>
                        {row.reward_rules.length > 0 && (
                          <div className="field-hint" data-testid={`card-rewards-summary-${acc.id}`}>
                            {row.reward_rules.map((r, idx) => (
                              <Fragment key={idx}>
                                {idx > 0 && " | "}
                                {r.category}: {formatBpsPercent(r.rate_bps)}
                                {r.cap_amount_minor != null && (
                                  <>
                                    {" · "}
                                    <MaskedMoneyValue
                                      valueMinor={r.cap_amount_minor}
                                      currency={acc.currency}
                                      scale={acc.currency_scale}
                                      maskAmounts={maskAmounts}
                                      testId={`card-reward-cap-${acc.id}-${idx}`}
                                    />
                                  </>
                                )}
                                {r.ends_on && ` · ${formatDate(r.ends_on)}`}
                              </Fragment>
                            ))}
                          </div>
                        )}
                        {rewards.length === 0 ? (
                          <span className="field-hint">{t("cc-rewards-empty")}</span>
                        ) : (
                          rewards.map((r, idx) => (
                            <div key={idx} className="quotes-form-inline">
                              <LedgerWriteInput
                                type="text"
                                aria-label={`${t("cc-reward-category")} ${idx + 1}`}
                                placeholder={t("cc-reward-category")}
                                value={r.category}
                                onChange={(e) =>
                                  setRewardDrafts((prev) => ({
                                    ...prev,
                                    [acc.id]: (prev[acc.id] ?? []).map((x, i) =>
                                      i === idx ? { ...x, category: e.target.value } : x,
                                    ),
                                  }))
                                }
                              />
                              <LedgerWriteInput
                                type="text"
                                aria-label={`${t("cc-reward-rate")} ${idx + 1}`}
                                placeholder="5"
                                value={r.rate_percent}
                                onChange={(e) =>
                                  setRewardDrafts((prev) => ({
                                    ...prev,
                                    [acc.id]: (prev[acc.id] ?? []).map((x, i) =>
                                      i === idx ? { ...x, rate_percent: e.target.value } : x,
                                    ),
                                  }))
                                }
                              />
                              <LedgerWriteInput
                                type="text"
                                inputMode="decimal"
                                className={maskAmounts ? "mono-num amount-masked" : "mono-num"}
                                aria-label={`${t("cc-reward-cap")} ${idx + 1}`}
                                placeholder={
                                  noPeekInput.isHidden(`card-cap-${acc.id}-${idx}`)
                                    ? "••••"
                                    : t("cc-reward-cap")
                                }
                                value={
                                  noPeekInput.isHidden(`card-cap-${acc.id}-${idx}`)
                                    ? ""
                                    : r.cap_amount
                                }
                                onChange={(e) => {
                                  noPeekInput.markEdited(`card-cap-${acc.id}-${idx}`);
                                  setRewardDrafts((prev) => ({
                                    ...prev,
                                    [acc.id]: (prev[acc.id] ?? []).map((x, i) =>
                                      i === idx ? { ...x, cap_amount: e.target.value } : x,
                                    ),
                                  }));
                                }}
                              />
                              <DateInputWithToday
                                today={today}
                                disabled={readOnly}
                                ariaLabel={`${t("cc-reward-ends-on")} ${idx + 1}`}
                                value={r.ends_on}
                                onChange={(next) =>
                                  setRewardDrafts((prev) => ({
                                    ...prev,
                                    [acc.id]: (prev[acc.id] ?? []).map((x, i) =>
                                      i === idx ? { ...x, ends_on: next } : x,
                                    ),
                                  }))
                                }
                              />
                              <LedgerWriteButton
                                type="button"
                                className="btn-sm btn-subtle"
                                onClick={() =>
                                  setRewardDrafts((prev) => ({
                                    ...prev,
                                    [acc.id]: (prev[acc.id] ?? []).filter((_, i) => i !== idx),
                                  }))
                                }
                              >
                                {t("ret-beneficiary-remove")}
                              </LedgerWriteButton>
                            </div>
                          ))
                        )}
                      </div>
                    </div>
                  </article>
                );
              })
            )}
          </div>
          )}

          <FooterAndSnapshot
            maskAmounts={maskAmounts}
            footer={effectiveCardsFooter}
            snapshot={cardsView.snapshot}
            rows={cardAccountRows}
            reportingCurrency={reportingCurrency}
            reportingScale={reportingScale}
            isFiltered={
              effectiveCardsStatus !== "open" ||
              !showZeroBalances ||
              selectedPersonId !== null ||
              hasActiveCardFilters
            }
            showCardTotals={true}
            today={today}
          />
        </>
      ) : (
        <>
          <CollapsibleHeaderSection>
            <div className="screen-filter-bar">
              <StatusFilterBar
                value={effectiveCashStatus}
                onChange={handleCashStatusChange}
                counts={cashStatusCounts}
                testId="cash-status-filter"
              />
              {onToggleShowZeroBalances && (
                <HideZeroToggleChip
                  showZeroBalances={showZeroBalances}
                  onToggle={onToggleShowZeroBalances}
                  hiddenZeroCount={hiddenZeroCashCount}
                  testId="cash-hide-zero-chip"
                />
              )}
              {!globalPersonFilter?.hideLocalPersonFilter && activePeople.length > 0 && (
                <PersonFilterBar
                  people={activePeople}
                  selectedPersonId={selectedPersonId}
                  allLabel={t("register-person-all")}
                  ariaLabel={t("nav-people")}
                  toggleOffOnReselect={true}
                  chipDataAttr="person"
                  testId="cash-person-filter"
                  totalCount={cashBeforePersonFilter.length}
                  countsByPersonId={cashCountsByPerson}
                  onSelectPerson={setSelectedPersonId}
                />
              )}
              <span className="tag-badge" data-testid="cash-row-count">
                {t("register-row-count", { count: displayedCash.length })}
              </span>
            </div>

            <BankAccountsFilterBar
              rows={cashAfterPersonFilter}
              filteredCount={displayedCash.length}
              today={today}
              kindFilter={bankKindFilter}
              onKindFilterChange={handleBankKindFilterChange}
              yieldFilter={bankYieldFilter}
              onYieldFilterChange={handleBankYieldFilterChange}
              onClearFilters={handleClearBankFilters}
            />

            <BankAccountsKpiStrip
              rows={displayedCash}
              reportingCurrency={reportingCurrency}
              reportingScale={reportingScale}
              today={today}
              maskAmounts={maskAmounts}
            />
          </CollapsibleHeaderSection>

          {selectedPersonId !== null &&
          cashAfterPersonFilter.length === 0 &&
          cashBeforePersonFilter.length > 0 ? (
            <EmptyState
              variant="filtered"
              testId="cards-cash-person-empty"
              message={t("cards-cash-no-person-matches", { person: selectedPersonName })}
              actionLabel={t("cards-cash-show-everyone")}
              onAction={() => setSelectedPersonId(null)}
              actionTestId="cards-cash-clear-person-filter"
            />
          ) : hasActiveBankFilters &&
          displayedCash.length === 0 &&
          cashAfterPersonFilter.length > 0 ? (
            <EmptyState
              variant="filtered"
              testId="bank-filter-empty"
              message={t("bank-filter-empty")}
              actionLabel={t("bank-filter-clear")}
              onAction={handleClearBankFilters}
              actionTestId="bank-filter-empty-clear"
            />
          ) : viewMode === "spreadsheet" ? (
            <div className="nw-scroll" data-testid="cash-spreadsheet-wrap">
              {editingCashRow && (
                <article
                  key={editingCashRow.account.id}
                  className="inv-card inline-edit-form-highlight"
                  data-testid={`cash-sheet-extras-editor-${editingCashRow.account.id}`}
                  data-editing="true"
                >
                  {renderSheetEditorHeader(
                    editingCashRow.account,
                    `cash-closed-badge-${editingCashRow.account.id}`,
                    () => cancelCashEditor(editingCashRow),
                  )}
                  {renderCashExtrasForm(editingCashRow)}
                </article>
              )}
              <BankAccountsSpreadsheet
                onOpenLogin={handleOpenLogin}
                onUpdateLoginUrl={(row, nextUrl) =>
                  saveInlineAccountLoginUrl({ client, onDataUpdated, onLockedError }, row, nextUrl)
                }
                client={client}
                rows={displayedCash}
                emptyMessage={cashView.rows.length === 0 ? t("cc-cash-empty") : undefined}
                signupBonuses={visibleCashSignupBonuses}
                today={today}
                lockEpoch={lockEpoch}
                reportingCurrency={reportingCurrency}
                reportingScale={reportingScale}
                maskAmounts={maskAmounts}
                enterAdvancesRow={enterAdvancesRow}
                showZeroBalances={showZeroBalances}
                onDataUpdated={onDataUpdated}
                onLockedError={onLockedError}
                onBanner={setBanner}
                onSelectRow={onSelectRow}
                onEditAccount={openCashEditor}
              />
            </div>
          ) : (
          <div className="nw-scroll" data-testid="cash-list">
            {displayedCash.length === 0 ? (
              <EmptyState
                variant={effectiveCashStatus === "closed" ? "filtered" : "default"}
                message={
                  effectiveCashStatus === "closed"
                    ? t("status-filter-empty-closed")
                    : t("cc-cash-empty")
                }
                actionLabel={
                  effectiveCashStatus === "closed"
                    ? t("sub-filter-show-all")
                    : !readOnly && onAddAccount
                      ? t("nav-add-account")
                      : undefined
                }
                onAction={
                  effectiveCashStatus === "closed"
                    ? () => handleCashStatusChange("all")
                    : !readOnly
                      ? onAddAccount
                      : undefined
                }
              />
            ) : (
              displayedCash.map((row) => {
                const acc = row.account;
                const isClosed = isClosedOnDate(acc.closed_on, today);
                const isEditingCash = editingCashId === acc.id;
                const accent = acc.is_joint
                  ? "var(--color-joint-accent)"
                  : (acc.primary_owner_color ?? "var(--color-joint-accent)");
                const cardStyle = { "--row-owner-accent": accent } as CSSProperties;

                return (
                  <article
                    key={acc.id}
                    className={[
                      isClosed ? "inv-card inv-card--closed" : "inv-card",
                      isEditingCash ? "inline-edit-form-highlight" : "",
                    ]
                      .filter(Boolean)
                      .join(" ")}
                    style={cardStyle}
                    data-testid={`cash-row-${acc.id}`}
                    data-editing={isEditingCash ? "true" : "false"}
                    onContextMenu={(e) =>
                      openContextMenu(
                        e,
                        buildAccountContextMenuEntries({
                          account: acc,
                          today,
                          maskAmounts,
                          formatMoney,
                          t,
                          onConfirmUnchanged: () => confirmInlineAccountUnchanged(accountCtx, acc),
                          onClearBalance: () => saveInlineAccountBalance(accountCtx, acc, null),
                          onOpenDetails: () => onSelectRow(acc),
                          onOpenLogin: (url) => openInlineLoginUrl(accountCtx, url),
                          onCloseAccount: () => closeInlineAccount(accountCtx, acc),
                          onReopenAccount: () => reopenInlineAccount(accountCtx, acc),
                        }),
                      )
                    }
                  >
                    <div className="inv-card-header">
                      <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
                        <span
                          className="owner-dot"
                          style={{ background: accent }}
                          aria-hidden="true"
                        />
                        <strong>{acc.name}</strong>
                        <span className="tag-badge">{localizeKind(acc.kind, t)}</span>
                        {isClosed && (
                          <ClosedBadge
                            closedOn={acc.closed_on}
                            testId={`cash-closed-badge-${acc.id}`}
                          />
                        )}
                        <Last4CopyPill
                          last4={acc.last4}
                          fullNumber={row.account_number ?? acc.account_number}
                          privacyMode={maskAmounts}
                          accountName={acc.name}
                          lockEpoch={lockEpoch}
                          testId={`bank-last4-pill-${acc.id}`}
                        />
                        {acc.is_joint && (
                          <span className="tag-badge tag-badge--joint">{t("badge-joint")}</span>
                        )}
                        <span className="field-hint">{acc.owner_names.join(", ")}</span>
                        <StalenessBadge staleness={acc.staleness} />
                      </div>
                      <div className="btn-row">
                        <LedgerWriteButton
                          type="button"
                          className="btn-sm"
                          disabled={readOnly}
                          aria-expanded={isEditingCash}
                          data-testid={`cash-edit-extras-btn-${acc.id}`}
                          onClick={() =>
                            isEditingCash ? cancelCashEditor(row) : openCashEditor(row)
                          }
                        >
                          {isEditingCash ? t("extras-edit-cancel") : t("cc-cash-edit-extras")}
                        </LedgerWriteButton>
                        <button
                          type="button"
                          className="btn-sm"
                          onClick={() => onSelectRow(acc)}
                        >
                          {t("register-inspect-row")}
                        </button>
                      </div>
                    </div>

                    <div className="inv-amounts-row">
                      <div>
                        <div className="metric-label">{t("col-balance")}</div>
                        {acc.balance_minor != null ? (
                          <MaskedMoneyValue
                            as="div"
                            valueMinor={acc.balance_minor}
                            currency={acc.currency}
                            scale={acc.currency_scale}
                            maskAmounts={maskAmounts}
                            className="mono-num text-strong"
                          />
                        ) : (
                          <div className="mono-num text-strong">{t("balance-unknown-dash")}</div>
                        )}
                      </div>
                      <div>
                        <div className="metric-label">{t("cc-cash-apy")}</div>
                        <div className="due-day-metric-value">
                          <span className="mono-num" data-testid={`cash-apy-${acc.id}`}>
                            {row.apy_bps != null ? formatBpsPercent(row.apy_bps) : t("balance-unknown-dash")}
                          </span>
                          {(() => {
                            const estAnnualMinor = computeAccountEstimatedAnnualInterestMinor(
                              row,
                              today,
                            );
                            if (estAnnualMinor <= 0n) {
                              return null;
                            }
                            const amount = formatMoney(
                              estAnnualMinor.toString(),
                              acc.currency,
                              acc.currency_scale,
                            );
                            return (
                              <MaskedValue
                                value={t("bank-est-interest-per-year", { amount })}
                                dotsText={t("bank-est-interest-per-year", { amount: "••••" })}
                                masked={maskAmounts}
                                className="bank-est-interest-pill mono-num"
                                testId={`cash-est-interest-${acc.id}`}
                              />
                            );
                          })()}
                        </div>
                      </div>
                      <div>
                        <div className="metric-label">{t("cc-cash-routing")}</div>
                        <div className="mono-num" data-testid={`cash-routing-${acc.id}`}>
                          {row.routing_number ?? t("detail-notes-empty")}
                        </div>
                      </div>
                      {row.promo_ends_on && (
                        <div>
                          <div className="metric-label">{t("cc-cash-promo-ends")}</div>
                          <div className="due-day-metric-value" data-testid={`cash-promo-ends-${acc.id}`}>
                            <span>{formatDate(row.promo_ends_on)}</span>
                            <BankPromoCountdownBadge
                              promoApyBps={row.apy_bps}
                              promoEndsOn={row.promo_ends_on}
                              promoText={row.promo_text}
                              today={today}
                              closed={isClosed}
                              testId={`bank-promo-badge-${acc.id}`}
                            />
                          </div>
                        </div>
                      )}
                    </div>

                    <AccountNotesBox
                      collapsible
                      summaryTestId={`cash-notes-snippet-${acc.id}`}
                      client={client}
                      account={acc}
                      lockEpoch={lockEpoch}
                      onDataUpdated={onDataUpdated}
                      onLockedError={onLockedError}
                      onBanner={setBanner}
                    />

                    <SignupBonusPanel
                      client={client}
                      account={acc}
                      bonuses={visibleCashSignupBonuses}
                      today={today}
                      maskAmounts={maskAmounts}
                      lockEpoch={lockEpoch}
                      onDataUpdated={onDataUpdated}
                      onLockedError={onLockedError}
                      onBanner={setBanner}
                    />

                    <div className="secret-box" data-testid={`cash-secrets-${acc.id}`}>
                      {renderSecretRow(
                        "cash_account_extras",
                        acc.id,
                        "account_number",
                        "cc-cash-account-number",
                        row.has_account_number,
                        "cash-secret",
                        !maskAmounts ? (row.account_number ?? acc.account_number ?? null) : null,
                        maskAmounts && acc.last4?.trim() ? `••••${acc.last4.trim()}` : undefined,
                      )}
                      {renderSecretRow(
                        "cash_account_extras",
                        acc.id,
                        "member_number",
                        "cc-cash-member-number",
                        row.has_member_number,
                        "cash-secret",
                      )}
                    </div>

                    {isEditingCash && renderCashExtrasForm(row)}
                  </article>
                );
              })
            )}
          </div>
          )}

          <FooterAndSnapshot
            maskAmounts={maskAmounts}
            footer={effectiveCashFooter}
            snapshot={cashView.snapshot}
            rows={cashAccountRows}
            reportingCurrency={reportingCurrency}
            reportingScale={reportingScale}
            isFiltered={
              effectiveCashStatus !== "open" ||
              !showZeroBalances ||
              selectedPersonId !== null ||
              hasActiveBankFilters
            }
            showCardTotals={false}
            today={today}
          />
        </>
      )}
    </section>
  );
});
