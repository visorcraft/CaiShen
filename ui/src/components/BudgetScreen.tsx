import { LedgerWriteButton, LedgerWriteForm, LedgerWriteInput, LedgerWriteSelect } from "./LedgerWriteControls";
import { useSearchTarget } from "@/hooks/useSearchTarget";
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { useI18n } from "@/i18n/I18nProvider";
import { minorUnitsToEditableString } from "@/i18n/format";
import type { StaticMessageId } from "@/i18n/keys";
import type { CaiShenClient } from "@/ipc/client";
import { beginEditorSecretLoad } from "./revealEditorSecrets";
import type {
  AccountRowDto,
  BudgetAmountKind,
  BudgetCadence,
  BudgetDueRuleKind,
  BudgetLineDto,
  BudgetLinkKind,
  BudgetTag,
  BudgetViewDto,
  EmploymentDto,
  IncomeLineDto,
  PayBasis,
  PayrollSplitKind,
  PersonDto,
  PolicyRowDto,
  PropertyRowDto,
  ServiceDto,
  ViewMode,
} from "@/ipc/types";
import { DateInputWithToday } from "./DateInputWithToday";
import { EmptyState } from "./EmptyState";
import { MaskedMoneyValue, MaskedPercentValue, MaskedValue, useNoPeekInputMask } from "./MaskedValue";
import { PasswordInput } from "./PasswordInput";
import {
  BudgetBillsTimelineStrip,
  computeUpcomingBillsTimeline,
  type BudgetBillWindow,
} from "./BudgetBillsTimelineStrip";
import { BudgetCashflowKpiStrip, computeBudgetCashflowKpis, type BudgetPeriodMode } from "./BudgetCashflowKpiStrip";
import { BudgetCategoryBreakdown } from "./BudgetCategoryBreakdown";
import { CollapsibleFormCard } from "./CollapsibleFormCard";
import { CollapsibleHeaderSection, HeaderSummaryAmount, ScreenHeader, useScreenChrome, withScreenChrome } from "./ScreenHeader";
import { FilterPillBar } from "./FilterPillBar";
import { useGlobalPersonFilter, useReportGlobalPersonCounts } from "@/hooks/useGlobalPersonFilter";
import { Last4CopyPill } from "./Last4CopyPill";
import { SecretFieldControl } from "./SecretFieldControl";
import { StatusBanner, type BannerMessage } from "./StatusBanner";
import { TabBar } from "./TabBar";
import { YearStepperInput } from "./YearStepperInput";
import { BudgetIncomeSpreadsheet, BudgetSpreadsheet, ViewModeToggle } from "./spreadsheet";
import { copyPlainText, useContextMenu, type ContextMenuEntry } from "./ContextMenu";
import { useConfirmDialog } from "./ConfirmDialog";
import { useToast } from "./ToastProvider";
import {
  bpsToEditablePercent,
  formatBpsPercent,
  parseOptionalInt,
  parseOptionalMoneyMinor,
  parsePercentToBps,
  parseRequiredMoneyMinor,
} from "./formHelpers";
import { useScreenActions } from "./useScreenActions";
import { useSecretActions } from "./useSecretActions";

const BUDGET_CADENCES: readonly { readonly code: BudgetCadence; readonly labelKey: StaticMessageId }[] = [
  { code: "weekly", labelKey: "cadence-weekly" },
  { code: "biweekly", labelKey: "cadence-biweekly" },
  { code: "semimonthly", labelKey: "cadence-semimonthly" },
  { code: "monthly", labelKey: "cadence-monthly" },
  { code: "quarterly", labelKey: "cadence-quarterly" },
  { code: "yearly", labelKey: "bgt-cadence-yearly" },
  { code: "annual", labelKey: "cadence-annual" },
  { code: "times_per_year", labelKey: "bgt-cadence-times-per-year" },
];

const AMOUNT_KINDS: readonly { readonly code: BudgetAmountKind; readonly labelKey: StaticMessageId }[] = [
  { code: "fixed", labelKey: "bgt-amount-kind-fixed" },
  { code: "average", labelKey: "bgt-amount-kind-average" },
  { code: "estimate", labelKey: "bgt-amount-kind-estimate" },
];

const DUE_RULES: readonly { readonly code: BudgetDueRuleKind; readonly labelKey: StaticMessageId }[] = [
  { code: "day_of_month", labelKey: "bgt-due-rule-day-of-month" },
  { code: "date", labelKey: "bgt-due-rule-date" },
  { code: "prepaid_through", labelKey: "bgt-due-rule-prepaid-through" },
];

const BUDGET_TAGS: readonly { readonly code: BudgetTag; readonly labelKey: StaticMessageId }[] = [
  { code: "debt_paydown", labelKey: "bgt-tag-debt-paydown" },
  { code: "transfer", labelKey: "bgt-tag-transfer" },
];

const LINK_KINDS: readonly { readonly code: BudgetLinkKind; readonly labelKey: StaticMessageId }[] = [
  { code: "loan", labelKey: "bgt-link-kind-loan" },
  { code: "policy", labelKey: "bgt-link-kind-policy" },
  { code: "property_hoa", labelKey: "bgt-link-kind-property-hoa" },
  { code: "property_tax", labelKey: "bgt-link-kind-property-tax" },
  { code: "service", labelKey: "bgt-link-kind-service" },
  { code: "tax_year", labelKey: "bgt-link-kind-tax-year" },
  { code: "card_payoff", labelKey: "bgt-link-kind-card-payoff" },
  { code: "retirement_education", labelKey: "bgt-link-kind-retirement-education" },
];

const PAY_BASES: readonly { readonly code: PayBasis; readonly labelKey: StaticMessageId }[] = [
  { code: "net", labelKey: "bgt-pay-basis-net" },
  { code: "gross", labelKey: "bgt-pay-basis-gross" },
];

const SPLIT_KINDS: readonly { readonly code: PayrollSplitKind; readonly labelKey: StaticMessageId }[] = [
  { code: "percent", labelKey: "bgt-split-kind-percent" },
  { code: "fixed", labelKey: "bgt-split-kind-fixed" },
  { code: "remainder", labelKey: "bgt-split-kind-remainder" },
];

const CATEGORY_SUGGESTIONS = [
  "housing",
  "utility",
  "insurance",
  "tax",
  "food",
  "transport",
  "telecom",
  "debt",
  "other",
] as const;

interface SplitDraft {
  account_id: number;
  split_kind: PayrollSplitKind | string;
  value: string;
}

const MIN_BUDGET_YEAR = 1970;
const MAX_BUDGET_YEAR = 2200;
const MIN_BUDGET_MONTH_INDEX = MIN_BUDGET_YEAR * 12;
const MAX_BUDGET_MONTH_INDEX = MAX_BUDGET_YEAR * 12 + 11;

export function formatBudgetMonthYm(year: number, month: number): string {
  const clampedYear = Math.min(MAX_BUDGET_YEAR, Math.max(MIN_BUDGET_YEAR, Math.trunc(year)));
  const clampedMonth = Math.min(12, Math.max(1, Math.trunc(month)));
  return `${String(clampedYear).padStart(4, "0")}-${String(clampedMonth).padStart(2, "0")}`;
}

export function parseBudgetMonthYm(monthYm: string): { year: number; month: number } | null {
  const match = /^(\d{4})-(\d{2})$/.exec(monthYm.trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  if (!Number.isInteger(year) || !Number.isInteger(month) || month < 1 || month > 12) {
    return null;
  }
  return { year, month };
}

/**
 * Pure UTC `YYYY-MM` month stepper without local timezone drift.
 * Handles Jan -> Dec (prev year) and Dec -> Jan (next year) rollovers cleanly.
 */
export function stepBudgetMonth(monthYm: string, deltaMonths: number): string {
  const parsed = parseBudgetMonthYm(monthYm);
  if (!parsed) return monthYm;
  const total = parsed.year * 12 + (parsed.month - 1) + Math.trunc(deltaMonths);
  const clamped = Math.min(MAX_BUDGET_MONTH_INDEX, Math.max(MIN_BUDGET_MONTH_INDEX, total));
  const nextYear = Math.floor(clamped / 12);
  const nextMonth = (clamped % 12) + 1;
  return `${String(nextYear).padStart(4, "0")}-${String(nextMonth).padStart(2, "0")}`;
}

/**
 * Formats `YYYY-MM` strictly in UTC so device timezone offsets never shift the month name.
 */
export function formatBudgetMonthLabel(monthYm: string, locale: string): string {
  const parsed = parseBudgetMonthYm(monthYm);
  if (!parsed) return monthYm;
  const utcDate = new Date(Date.UTC(parsed.year, parsed.month - 1, 1));
  return new Intl.DateTimeFormat(locale, {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(utcDate);
}

export type BillCadenceFilter = "all" | "monthly" | "annual" | "other";
export type BillAutopayFilter = "all" | "auto" | "manual";

export function classifyBillCadence(cadence: string): "monthly" | "annual" | "other" {
  const normalized = cadence.trim().toLowerCase();
  if (normalized === "monthly") return "monthly";
  if (normalized === "annual" || normalized === "yearly") return "annual";
  return "other";
}

export interface IncomeCadenceCount {
  readonly cadence: string;
  readonly count: number;
}

export interface IncomeCadenceCounts {
  readonly total: number;
  readonly byCadence: Readonly<Record<string, number>>;
  readonly populated: readonly IncomeCadenceCount[];
}

export function computeIncomeCadenceCounts(
  incomes: readonly IncomeLineDto[],
): IncomeCadenceCounts {
  const counts: Record<string, number> = {};
  for (const inc of incomes) {
    const key = inc.cadence.trim().toLowerCase();
    if (!key) continue;
    counts[key] = (counts[key] ?? 0) + 1;
  }
  const canonicalOrder: readonly string[] = BUDGET_CADENCES.map((c) => c.code);
  const seen = new Set<string>();
  const populated: IncomeCadenceCount[] = [];
  for (const code of canonicalOrder) {
    const count = counts[code];
    if (count && count > 0) {
      populated.push({ cadence: code, count });
      seen.add(code);
    }
  }
  const extras = Object.keys(counts)
    .filter((k) => !seen.has(k) && (counts[k] ?? 0) > 0)
    .sort();
  for (const code of extras) {
    populated.push({ cadence: code, count: counts[code]! });
  }
  return {
    total: incomes.length,
    byCadence: counts,
    populated,
  };
}

export function filterBudgetIncomes(
  incomes: readonly IncomeLineDto[],
  query: string,
  cadenceFilter: string,
): IncomeLineDto[] {
  const normalizedCadence = cadenceFilter.trim().toLowerCase();
  const trimmedQuery = query.trim().toLowerCase();
  const hasCadenceFilter = normalizedCadence.length > 0 && normalizedCadence !== "all";
  if (!hasCadenceFilter && !trimmedQuery) {
    return [...incomes];
  }
  return incomes.filter((inc) => {
    const incCadence = inc.cadence.trim().toLowerCase();
    if (hasCadenceFilter && incCadence !== normalizedCadence) {
      return false;
    }
    if (trimmedQuery) {
      const haystack = [
        inc.name,
        inc.person_name ?? "",
        inc.notes ?? "",
        incCadence,
        incCadence.replace(/_/g, " "),
      ]
        .join(" ")
        .toLowerCase();
      if (!haystack.includes(trimmedQuery)) {
        return false;
      }
    }
    return true;
  });
}

export interface BudgetScreenProps {
  client: CaiShenClient;
  view: BudgetViewDto;
  year: number;
  month: number;
  onChangeMonth: (year: number, month: number) => void;
  people: PersonDto[];
  accounts: AccountRowDto[];
  properties: PropertyRowDto[];
  policies: PolicyRowDto[];
  viewMode?: ViewMode;
  onChangeViewMode?: (next: ViewMode) => void;
  maskAmounts?: boolean;
  enterAdvancesRow?: boolean;
  confirmBeforeDelete?: boolean;
  today: string;
  lockEpoch: number;
  reportingCurrency: string;
  reportingScale: number;
  onDataUpdated: () => Promise<void>;
  onLockedError: () => void;
}

function buildSplitDrafts(
  employments: readonly EmploymentDto[],
  reportingScale: number,
  prev?: Record<number, SplitDraft[]>,
): Record<number, SplitDraft[]> {
  const next: Record<number, SplitDraft[]> = {};
  for (const emp of employments) {
    next[emp.id] =
      prev?.[emp.id] ??
      emp.splits.map((s) => ({
        account_id: s.account_id,
        split_kind: s.split_kind,
        value:
          s.split_kind === "percent"
            ? bpsToEditablePercent(s.amount_or_bps ? Number(s.amount_or_bps) : null)
            : s.split_kind === "fixed"
              ? minorUnitsToEditableString(s.amount_or_bps, reportingScale)
              : "",
      }));
  }
  return next;
}

export const BudgetScreen = withScreenChrome(function BudgetScreen({
  client,
  view,
  year,
  month,
  onChangeMonth,
  people,
  accounts,
  properties,
  policies,
  viewMode = "boxes",
  onChangeViewMode,
  maskAmounts = false,
  enterAdvancesRow = true,
  confirmBeforeDelete = true,
  today,
  lockEpoch,
  reportingCurrency,
  reportingScale,
  onDataUpdated,
  onLockedError,
}: BudgetScreenProps) {
  const { locale, t, formatMoney, formatDate, formatError } = useI18n();
  const { confirm } = useConfirmDialog();
  const { pushToast } = useToast();
  const noPeekInput = useNoPeekInputMask(maskAmounts, lockEpoch);
  const deleteBusyRef = useRef(false);
  const { openContextMenu } = useContextMenu();
  const { headerCollapsed } = useScreenChrome();
  const selectedPersonId = useGlobalPersonFilter()?.selectedPersonId ?? null;
  const [sheetBillsEditorEpoch, setSheetBillsEditorEpoch] = useState<number | null>(null);
  const activePeople = useMemo(() => people.filter((p) => !p.archived), [people]);
  const openAccounts = useMemo(() => accounts.filter((a) => !a.closed_on), [accounts]);
  const openCashAccounts = useMemo(
    () =>
      openAccounts.filter(
        (a) =>
          a.kind === "checking" ||
          a.kind === "savings" ||
          a.kind === "cash" ||
          a.kind === "gift_card",
      ),
    [openAccounts],
  );
  const linkableAccountsForKind = (kind: string): AccountRowDto[] => {
    if (kind === "card_payoff") {
      return openAccounts.filter((a) => a.kind === "credit_card" || a.kind === "debit_card");
    }
    if (kind === "loan") {
      return openAccounts.filter((a) => a.kind === "loan");
    }
    if (kind === "retirement_education") {
      return openAccounts.filter((a) => a.kind === "retirement" || a.kind === "education");
    }
    return openAccounts;
  };

  const servicesById = useMemo(
    () => new Map(view.services.map((s) => [s.id, s])),
    [view.services],
  );
  const linkedServiceIds = useMemo(() => {
    const ids = new Set<number>();
    for (const line of view.lines) {
      if (line.linked_service_id != null) {
        ids.add(line.linked_service_id);
      }
    }
    return ids;
  }, [view.lines]);
  const unlinkedServices = useMemo(
    () => view.services.filter((s) => !linkedServiceIds.has(s.id)),
    [view.services, linkedServiceIds],
  );
  const unifiedBillsCount = view.lines.length + unlinkedServices.length;

  const searchTable = useSearchTarget()?.table;
  const [tab, setTab] = useState<"bills" | "income">(searchTable === "income_line" || searchTable === "employment" ? "income" : "bills");
  const [billsFilter, setBillsFilter] = useState<"all" | "bills" | "services">(searchTable === "service" ? "services" : "all");
  const [billsSearchQuery, setBillsSearchQuery] = useState("");
  const [cadenceFilter, setCadenceFilter] = useState<BillCadenceFilter>("all");
  const [autopayFilter, setAutopayFilter] = useState<BillAutopayFilter>("all");
  const [dueWindowFilter, setDueWindowFilter] = useState<BudgetBillWindow | null>(null);
  const [incomeSearchQuery, setIncomeSearchQuery] = useState("");
  const [incomeCadenceFilter, setIncomeCadenceFilter] = useState<string>("all");
  const [activeBillsForm, setActiveBillsForm] = useState<"line" | "service">("line");
  const [lineFormOverride, setLineFormOverride] = useState<{
    epoch: number;
    open: boolean;
  } | null>(null);
  const [incFormOverride, setIncFormOverride] = useState<{
    epoch: number;
    open: boolean;
  } | null>(null);
  const [banner, setBanner] = useState<BannerMessage | null>(null);

  const upcomingBillsTimeline = useMemo(
    () => computeUpcomingBillsTimeline(view.lines, today, reportingCurrency),
    [reportingCurrency, today, view.lines],
  );

  const handleToggleDueWindow = useCallback((win: BudgetBillWindow) => {
    setDueWindowFilter((prev) => (prev === win ? null : win));
  }, []);

  const incomeInScope = useMemo(
    () => selectedPersonId === null ? view.income_lines
      : view.income_lines.filter((line) => line.person_id === selectedPersonId),
    [selectedPersonId, view.income_lines],
  );
  const employmentInScope = useMemo(
    () => selectedPersonId === null ? view.employments
      : view.employments.filter((employment) => employment.person_id === selectedPersonId),
    [selectedPersonId, view.employments],
  );
  const incomeTabPersonCounts = useMemo(() => {
    const counts = new Map<number, number>();
    for (const line of view.income_lines) {
      if (line.person_id != null) {
        counts.set(line.person_id, (counts.get(line.person_id) ?? 0) + 1);
      }
    }
    for (const emp of view.employments) {
      if (emp.person_id != null) {
        counts.set(emp.person_id, (counts.get(emp.person_id) ?? 0) + 1);
      }
    }
    return counts;
  }, [view.employments, view.income_lines]);
  useReportGlobalPersonCounts(
    tab === "income" ? view.income_lines.length + view.employments.length : undefined,
    tab === "income" ? incomeTabPersonCounts : undefined,
  );
  const incomeCadenceCounts = useMemo(() => computeIncomeCadenceCounts(incomeInScope), [incomeInScope]);
  const noIncomeMessage = t(selectedPersonId === null ? "bgt-inc-empty" : "bgt-income-person-empty");

  const trimmedIncomeQuery = incomeSearchQuery.trim().toLowerCase();
  const hasActiveIncomeFilters =
    trimmedIncomeQuery.length > 0 || incomeCadenceFilter !== "all";

  const clearIncomeFilters = useCallback(() => {
    setIncomeSearchQuery("");
    setIncomeCadenceFilter("all");
  }, []);

  const filteredIncomeLines = useMemo(
    () => filterBudgetIncomes(incomeInScope, incomeSearchQuery, incomeCadenceFilter),
    [incomeCadenceFilter, incomeInScope, incomeSearchQuery],
  );

  const trimmedBillsQuery = billsSearchQuery.trim().toLowerCase();
  const hasActiveBillsFilters =
    trimmedBillsQuery.length > 0 ||
    cadenceFilter !== "all" ||
    autopayFilter !== "all" ||
    dueWindowFilter !== null;

  const clearBillsFilters = () => {
    setBillsSearchQuery("");
    setCadenceFilter("all");
    setAutopayFilter("all");
    setDueWindowFilter(null);
  };

  const filteredLines = useMemo(() => {
    if (!hasActiveBillsFilters) return view.lines;
    const dueWindowIds =
      dueWindowFilter !== null
        ? upcomingBillsTimeline.byWindow[dueWindowFilter].billIds
        : null;
    return view.lines.filter((line) => {
      if (dueWindowIds !== null && !dueWindowIds.has(line.id)) {
        return false;
      }
      if (cadenceFilter !== "all" && classifyBillCadence(line.cadence) !== cadenceFilter) {
        return false;
      }
      if (autopayFilter === "auto" && !line.autopay) return false;
      if (autopayFilter === "manual" && line.autopay) return false;
      if (trimmedBillsQuery) {
        const linkedSvc =
          line.linked_service_id != null
            ? servicesById.get(line.linked_service_id)
            : undefined;
        const haystack = [
          line.name,
          line.category,
          line.cadence,
          line.source_label ?? "",
          line.pay_from_account_name ?? "",
          linkedSvc?.provider_name ?? "",
          linkedSvc?.name ?? "",
          line.notes ?? "",
        ]
          .join(" ")
          .toLowerCase();
        if (!haystack.includes(trimmedBillsQuery)) return false;
      }
      return true;
    });
  }, [
    autopayFilter,
    cadenceFilter,
    dueWindowFilter,
    hasActiveBillsFilters,
    servicesById,
    trimmedBillsQuery,
    upcomingBillsTimeline,
    view.lines,
  ]);

  const filterServicesList = (list: readonly ServiceDto[]): ServiceDto[] => {
    if (!hasActiveBillsFilters) return [...list];
    if (cadenceFilter !== "all" || dueWindowFilter !== null) return [];
    return list.filter((svc) => {
      if (autopayFilter === "auto" && !svc.autopay) return false;
      if (autopayFilter === "manual" && svc.autopay) return false;
      if (trimmedBillsQuery) {
        const haystack = [
          svc.name,
          svc.provider_name,
          maskAmounts ? "" : (svc.rate_text ?? ""),
          svc.property_nickname ?? "",
          svc.pay_from_account_name ?? "",
          svc.notes ?? "",
        ]
          .join(" ")
          .toLowerCase();
        if (!haystack.includes(trimmedBillsQuery)) return false;
      }
      return true;
    });
  };

  const filteredServices = useMemo(
    () => filterServicesList(view.services),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      autopayFilter,
      maskAmounts,
      cadenceFilter,
      dueWindowFilter,
      hasActiveBillsFilters,
      trimmedBillsQuery,
      view.services,
    ],
  );
  const filteredUnlinkedServices = useMemo(
    () => filterServicesList(unlinkedServices),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      autopayFilter,
      maskAmounts,
      cadenceFilter,
      dueWindowFilter,
      hasActiveBillsFilters,
      trimmedBillsQuery,
      unlinkedServices,
    ],
  );

  const manualPayCount = useMemo(() => {
    if (billsFilter === "bills") {
      return view.lines.filter((line) => !line.autopay).length;
    }
    if (billsFilter === "services") {
      return view.services.filter((svc) => !svc.autopay).length;
    }
    return (
      view.lines.filter((line) => !line.autopay).length +
      unlinkedServices.filter((svc) => !svc.autopay).length
    );
  }, [billsFilter, unlinkedServices, view.lines, view.services]);

  const totalInScopeCount =
    billsFilter === "bills"
      ? view.lines.length
      : billsFilter === "services"
        ? view.services.length
        : unifiedBillsCount;

  const filteredInScopeCount =
    billsFilter === "bills"
      ? filteredLines.length
      : billsFilter === "services"
        ? filteredServices.length
        : filteredLines.length + filteredUnlinkedServices.length;

  const hasAnyBillsOrServices = unifiedBillsCount > 0 || view.services.length > 0;
  const secretActions = useSecretActions({
    client,
    lockEpoch,
    onLockedError,
    onNotice: setBanner,
  });

  const [statedIncomeInput, setStatedIncomeInput] = useState("");
  const [statedEditVersion, setStatedEditVersion] = useState<number | null>(null);
  const [statedBusy, setStatedBusy] = useState(false);
  const statedBusyRef = useRef(false);
  const statedButtonRef = useRef<HTMLButtonElement>(null);
  const statedInputRef = useRef<HTMLInputElement>(null);
  const lockEpochRef = useRef(lockEpoch);
  lockEpochRef.current = lockEpoch;
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const closeStatedIncome = () => {
    setStatedEditVersion(null);
    setStatedIncomeInput("");
    statedButtonRef.current?.focus();
  };

  useEffect(() => {
    if (statedEditVersion !== null) statedInputRef.current?.focus();
  }, [statedEditVersion]);

  // Budget Line form state
  const [editingLineId, setEditingLineId] = useState<number | null>(null);
  const [lineEditFocusSeq, setLineEditFocusSeq] = useState(0);
  const [editingLineVersion, setEditingLineVersion] = useState(1);
  const [lineName, setLineName] = useState("");
  const [lineAmount, setLineAmount] = useState("");
  const [lineAmountKind, setLineAmountKind] = useState<string>("fixed");
  const [lineCadence, setLineCadence] = useState<string>("monthly");
  const [lineTimesPerYear, setLineTimesPerYear] = useState("");
  const [lineCategory, setLineCategory] = useState("housing");
  const [lineTag, setLineTag] = useState("");
  const [lineIncluded, setLineIncluded] = useState(true);
  const [lineDueRule, setLineDueRule] = useState("");
  const [lineDueDay, setLineDueDay] = useState("");
  const [lineDueDate, setLineDueDate] = useState("");
  const [linePrepaidThrough, setLinePrepaidThrough] = useState("");
  const [lineAutopay, setLineAutopay] = useState(false);
  const [linePayFromId, setLinePayFromId] = useState("");
  const [lineUrl, setLineUrl] = useState("");
  const [lineLinkKind, setLineLinkKind] = useState("");
  const [lineLinkedAccountId, setLineLinkedAccountId] = useState("");
  const [lineLinkedPropertyId, setLineLinkedPropertyId] = useState("");
  const [lineLinkedServiceId, setLineLinkedServiceId] = useState("");
  const [lineLinkedPolicyIds, setLineLinkedPolicyIds] = useState<number[]>([]);
  const [lineLinkedTaxYear, setLineLinkedTaxYear] = useState("");
  const [lineNotes, setLineNotes] = useState("");
  const [lineBusy, setLineBusy] = useState(false);

  // Employment form state
  const [editingEmpId, setEditingEmpId] = useState<number | null>(null);
  const [editingEmpVersion, setEditingEmpVersion] = useState(1);
  const [empPersonId, setEmpPersonId] = useState<number>(activePeople[0]?.id ?? 0);
  const [empEmployer, setEmpEmployer] = useState("");
  const [empJobTitle, setEmpJobTitle] = useState("");
  const [empHiredOn, setEmpHiredOn] = useState(today || `${year}-01-01`);
  const [empEndedOn, setEmpEndedOn] = useState("");
  const [empWorkPhone, setEmpWorkPhone] = useState("");
  const [empWorkAddress, setEmpWorkAddress] = useState("");
  const [empPayAmount, setEmpPayAmount] = useState("");
  const [empPayCadence, setEmpPayCadence] = useState<string>("biweekly");
  const [empTimesPerYear, setEmpTimesPerYear] = useState("");
  const [empPayBasis, setEmpPayBasis] = useState<string>("net");
  const [empIncluded, setEmpIncluded] = useState(true);
  const [empPayrollUrl, setEmpPayrollUrl] = useState("");
  const [empRetUrl, setEmpRetUrl] = useState("");
  const [empDeferral, setEmpDeferral] = useState("");
  const [empRetAccountId, setEmpRetAccountId] = useState("");
  const [empMatchDesc, setEmpMatchDesc] = useState("");
  const [empMatchPct, setEmpMatchPct] = useState("");
  const [empMatchCap, setEmpMatchCap] = useState("");
  const [empNotes, setEmpNotes] = useState("");
  const [empBusy, setEmpBusy] = useState(false);

  // Per-employment payroll splits drafts
  const [splitDrafts, setSplitDrafts] = useState<Record<number, SplitDraft[]>>(() =>
    buildSplitDrafts(view.employments, reportingScale),
  );
  const [busySplitEmpId, setBusySplitEmpId] = useState<number | null>(null);
  const prevEmploymentsRef = useRef({
    employments: view.employments,
    reportingScale,
  });

  // Non-paycheck Income Line form state
  const [editingIncId, setEditingIncId] = useState<number | null>(null);
  const [incEditFocusSeq, setIncEditFocusSeq] = useState(0);
  const [editingIncVersion, setEditingIncVersion] = useState(1);
  const [incName, setIncName] = useState("");
  const [incPersonId, setIncPersonId] = useState("");
  const [incAmount, setIncAmount] = useState("");
  const [incCadence, setIncCadence] = useState<string>("monthly");
  const [incTimesPerYear, setIncTimesPerYear] = useState("");
  const [incIncluded, setIncIncluded] = useState(true);
  const [incNotes, setIncNotes] = useState("");
  const [incBusy, setIncBusy] = useState(false);

  // Service / Utility form state
  const [editingSvcId, setEditingSvcId] = useState<number | null>(null);
  const [editingSvcVersion, setEditingSvcVersion] = useState(1);
  const [svcName, setSvcName] = useState("");
  const [svcProvider, setSvcProvider] = useState("");
  const [svcAcctNum, setSvcAcctNum] = useState("");
  const [svcClearAcctNum, setSvcClearAcctNum] = useState(false);
  const svcSecretLoadGen = useRef(0);
  const svcClearAcctNumRef = useRef(false);
  svcClearAcctNumRef.current = svcClearAcctNum;
  const [svcLast4, setSvcLast4] = useState("");
  const [svcLoginUrl, setSvcLoginUrl] = useState("");
  const [svcLoginUser, setSvcLoginUser] = useState("");
  const [svcAddress, setSvcAddress] = useState("");
  const [svcPropertyId, setSvcPropertyId] = useState("");
  const [svcStartedOn, setSvcStartedOn] = useState("");
  const [svcRateText, setSvcRateText] = useState("");
  const [svcRateDetail, setSvcRateDetail] = useState("");
  const [svcRateNumeric, setSvcRateNumeric] = useState("");
  const [svcRateLockEnds, setSvcRateLockEnds] = useState("");
  const [svcAutopay, setSvcAutopay] = useState(false);
  const [svcPayFromId, setSvcPayFromId] = useState("");
  const [svcAutopayDay, setSvcAutopayDay] = useState("");
  const [svcPrepaidThrough, setSvcPrepaidThrough] = useState("");
  const [svcUrl, setSvcUrl] = useState("");
  const [svcNotes, setSvcNotes] = useState("");
  const [svcBusy, setSvcBusy] = useState(false);

  // Synchronously reset filters, banners, and collapsible form state on lockEpoch change
  const [periodMode, setPeriodMode] = useState<BudgetPeriodMode>("monthly");
  const [prevLockEpoch, setPrevLockEpoch] = useState(lockEpoch);
  if (prevLockEpoch !== lockEpoch) {
    setPrevLockEpoch(lockEpoch);
    setPeriodMode("monthly");
    setStatedEditVersion(null);
    setStatedIncomeInput("");
    statedBusyRef.current = false;
    deleteBusyRef.current = false;
    setStatedBusy(false);
    setLineBusy(false);
    setEmpBusy(false);
    setIncBusy(false);
    setSvcBusy(false);
    setBusySplitEmpId(null);
    if (billsFilter !== "all") setBillsFilter("all");
    if (billsSearchQuery !== "") setBillsSearchQuery("");
    if (cadenceFilter !== "all") setCadenceFilter("all");
    if (autopayFilter !== "all") setAutopayFilter("all");
    if (dueWindowFilter !== null) setDueWindowFilter(null);
    if (incomeSearchQuery !== "") setIncomeSearchQuery("");
    if (incomeCadenceFilter !== "all") setIncomeCadenceFilter("all");
    if (lineFormOverride !== null) setLineFormOverride(null);
    if (incFormOverride !== null) setIncFormOverride(null);
    if (editingLineId !== null) setEditingLineId(null);
    setLineEditFocusSeq(0);
    if (editingIncId !== null) setEditingIncId(null);
    setIncEditFocusSeq(0);
    if (banner !== null) setBanner(null);
  }

  const lineFormExpanded =
    editingLineId !== null
      ? true
      : lineFormOverride !== null && lineFormOverride.epoch === lockEpoch
        ? lineFormOverride.open
        : view.lines.length === 0;

  const incFormExpanded =
    editingIncId !== null
      ? true
      : incFormOverride !== null && incFormOverride.epoch === lockEpoch
        ? incFormOverride.open
        : view.income_lines.length === 0;

  useEffect(() => {
    if (activePeople.length > 0 && !activePeople.some((p) => p.id === empPersonId)) {
      setEmpPersonId(activePeople[0]!.id);
    }
  }, [activePeople, empPersonId]);

  useEffect(() => {
    if (
      prevEmploymentsRef.current.employments === view.employments &&
      prevEmploymentsRef.current.reportingScale === reportingScale
    ) {
      return;
    }
    prevEmploymentsRef.current = { employments: view.employments, reportingScale };
    setSplitDrafts((prev) => buildSplitDrafts(view.employments, reportingScale, prev));
  }, [view.employments, reportingScale]);

  const { handleError, openExternalUrl: handleOpenExternalUrl } = useScreenActions({
    client,
    onLockedError,
    onBanner: setBanner,
    onConflict: onDataUpdated,
  });

  const parseReqMoney = (raw: string): string =>
    parseRequiredMoneyMinor(raw, reportingScale, locale);

  const parseOptMoney = (raw: string): string | null =>
    parseOptionalMoneyMinor(raw, reportingScale, locale);

  const currentYm = formatBudgetMonthYm(year, month);
  const todayYm = useMemo(() => {
    const candidate = today.slice(0, 7);
    return parseBudgetMonthYm(candidate) ? candidate : null;
  }, [today]);
  const isCurrentMonth = todayYm !== null && currentYm === todayYm;

  const applyMonthYm = (nextYm: string) => {
    const parsed = parseBudgetMonthYm(nextYm);
    if (parsed) {
      onChangeMonth(parsed.year, parsed.month);
    }
  };

  const stepMonth = (delta: number) => {
    applyMonthYm(stepBudgetMonth(currentYm, delta));
  };

  const localizeCadence = (code: string): string => {
    const found = BUDGET_CADENCES.find((c) => c.code === code);
    return found ? t(found.labelKey) : code;
  };

  const localizeTag = (tag: string): string => {
    const found = BUDGET_TAGS.find((item) => item.code === tag);
    return found ? t(found.labelKey) : tag;
  };

  const localizeLinkKind = (kind: string): string => {
    const found = LINK_KINDS.find((item) => item.code === kind);
    return found ? t(found.labelKey) : kind;
  };

  const handleSaveStatedIncome = async (e: FormEvent) => {
    e.preventDefault();
    if (statedBusyRef.current || statedEditVersion === null) return;
    const startEpoch = lockEpochRef.current;
    statedBusyRef.current = true;
    setStatedBusy(true);
    setBanner(null);
    try {
      const amount = parseOptMoney(statedIncomeInput);
      await client.setStatedAnnualAfterTaxIncome({
        amount_minor: amount,
        expected_version: statedEditVersion,
      });
      if (!mountedRef.current || lockEpochRef.current !== startEpoch) return;
      closeStatedIncome();
      await onDataUpdated();
      if (mountedRef.current && lockEpochRef.current === startEpoch) {
        pushToast({ kind: "success", text: t("bgt-stated-income-saved") });
      }
    } catch (err) {
      if (mountedRef.current && lockEpochRef.current === startEpoch) handleError(err);
    } finally {
      if (lockEpochRef.current === startEpoch) {
        statedBusyRef.current = false;
        if (mountedRef.current) setStatedBusy(false);
      }
    }
  };

  const resetLineForm = () => {
    setSheetBillsEditorEpoch(null);
    setEditingLineId(null);
    setEditingLineVersion(1);
    setLineName("");
    setLineAmount("");
    setLineAmountKind("fixed");
    setLineCadence("monthly");
    setLineTimesPerYear("");
    setLineCategory("housing");
    setLineTag("");
    setLineIncluded(true);
    setLineDueRule("");
    setLineDueDay("");
    setLineDueDate("");
    setLinePrepaidThrough("");
    setLineAutopay(false);
    setLinePayFromId("");
    setLineUrl("");
    setLineLinkKind("");
    setLineLinkedAccountId("");
    setLineLinkedPropertyId("");
    setLineLinkedServiceId("");
    setLineLinkedPolicyIds([]);
    setLineLinkedTaxYear("");
    setLineNotes("");
  };

  const handleLineFormExpandedChange = (next: boolean) => {
    if (!next && editingLineId !== null) {
      resetLineForm();
    }
    setLineFormOverride({ epoch: lockEpoch, open: next });
    if (!next) setSheetBillsEditorEpoch(null);
  };

  const startEditLine = (line: BudgetLineDto) => {
    setTab("bills");
    setActiveBillsForm("line");
    setEditingLineId(line.id);
    setLineEditFocusSeq((seq) => seq + 1);
    setEditingLineVersion(line.version);
    setLineName(line.name);
    setLineAmount(minorUnitsToEditableString(line.amount_minor, reportingScale));
    setLineAmountKind(line.amount_kind);
    setLineCadence(line.cadence);
    setLineTimesPerYear(line.times_per_year != null ? String(line.times_per_year) : "");
    setLineCategory(line.category);
    setLineTag(line.tag ?? "");
    setLineIncluded(line.included);
    setLineDueRule(line.due_rule_kind ?? "");
    setLineDueDay(line.due_day != null ? String(line.due_day) : "");
    setLineDueDate(line.due_date ?? "");
    setLinePrepaidThrough(line.prepaid_through ?? "");
    setLineAutopay(line.autopay);
    setLinePayFromId(line.pay_from_account_id != null ? String(line.pay_from_account_id) : "");
    setLineUrl(line.url ?? "");
    setLineLinkKind(line.link_kind ?? "");
    setLineLinkedAccountId(line.linked_account_id != null ? String(line.linked_account_id) : "");
    setLineLinkedPropertyId(line.linked_property_id != null ? String(line.linked_property_id) : "");
    setLineLinkedServiceId(line.linked_service_id != null ? String(line.linked_service_id) : "");
    setLineLinkedPolicyIds([...line.linked_policy_ids]);
    setLineLinkedTaxYear(line.linked_tax_year != null ? String(line.linked_tax_year) : "");
    setLineNotes(line.notes ?? "");
  };

  const handleSubmitLine = async (e: FormEvent) => {
    e.preventDefault();
    if (!lineName.trim() || !lineCategory.trim()) return;
    const parsedTimesPerYear =
      lineCadence === "times_per_year" ? parseOptionalInt(lineTimesPerYear, 1, 366) : null;
    const parsedDueDay = parseOptionalInt(lineDueDay, 1, 31);
    const parsedLinkedTaxYear = parseOptionalInt(lineLinkedTaxYear, 1900, 2200);
    if (
      parsedTimesPerYear === "INVALID" ||
      parsedDueDay === "INVALID" ||
      parsedLinkedTaxYear === "INVALID"
    ) {
      setBanner({ kind: "error", text: formatError("invalid_constraint") });
      return;
    }
    const startEpoch = lockEpochRef.current;
    setLineBusy(true);
    setBanner(null);
    try {
      const amountMinor = parseReqMoney(lineAmount);
      const payload = {
        name: lineName.trim(),
        amount_minor: amountMinor,
        amount_kind: lineAmountKind,
        cadence: lineCadence,
        times_per_year: parsedTimesPerYear,
        due_rule_kind: lineDueRule || null,
        due_day: parsedDueDay,
        due_date: lineDueDate.trim() || null,
        pay_from_account_id: linePayFromId ? Number(linePayFromId) : null,
        autopay: lineAutopay,
        url: lineUrl.trim() || null,
        category: lineCategory.trim(),
        tag: lineTag || null,
        included: lineIncluded,
        prepaid_through: linePrepaidThrough.trim() || null,
        link_kind: lineLinkKind || null,
        linked_account_id: lineLinkedAccountId ? Number(lineLinkedAccountId) : null,
        linked_property_id: lineLinkedPropertyId ? Number(lineLinkedPropertyId) : null,
        linked_service_id: lineLinkedServiceId ? Number(lineLinkedServiceId) : null,
        linked_policy_ids: lineLinkKind === "policy" ? lineLinkedPolicyIds : [],
        linked_tax_year: parsedLinkedTaxYear,
        notes: lineNotes.trim() || null,
      };
      if (editingLineId !== null) {
        const updated = await client.updateBudgetLine({
          id: editingLineId,
          expected_version: editingLineVersion,
          ...payload,
        });
        if (!mountedRef.current || lockEpochRef.current !== startEpoch) return;
        await onDataUpdated();
        if (!mountedRef.current || lockEpochRef.current !== startEpoch) return;
        resetLineForm();
        pushToast({ kind: "success", text: t("bgt-line-updated", { name: updated.name }) });
      } else {
        const created = await client.createBudgetLine(payload);
        if (!mountedRef.current || lockEpochRef.current !== startEpoch) return;
        setLineFormOverride({ epoch: startEpoch, open: true });
        await onDataUpdated();
        if (!mountedRef.current || lockEpochRef.current !== startEpoch) return;
        resetLineForm();
        pushToast({ kind: "success", text: t("bgt-line-created", { name: created.name }) });
      }
    } catch (err) {
      if (mountedRef.current && lockEpochRef.current === startEpoch) handleError(err);
    } finally {
      if (mountedRef.current && lockEpochRef.current === startEpoch) setLineBusy(false);
    }
  };

  const handleCopyFromSource = async (line: BudgetLineDto) => {
    const startEpoch = lockEpochRef.current;
    setLineBusy(true);
    setBanner(null);
    try {
      const updated = await client.copyBudgetLineFromSource({
        id: line.id,
        expected_version: line.version,
      });
      if (!mountedRef.current || lockEpochRef.current !== startEpoch) return;
      await onDataUpdated();
      if (!mountedRef.current || lockEpochRef.current !== startEpoch) return;
      pushToast({ kind: "success", text: t("bgt-line-copied-source", { name: updated.name }) });
    } catch (err) {
      if (mountedRef.current && lockEpochRef.current === startEpoch) handleError(err);
    } finally {
      if (mountedRef.current && lockEpochRef.current === startEpoch) setLineBusy(false);
    }
  };

  const handleDeleteLine = async (id: number) => {
    if (deleteBusyRef.current) return;
    const startEpoch = lockEpochRef.current;
    deleteBusyRef.current = true;
    let startedMutation = false;
    try {
      const target = view.lines.find((l) => l.id === id);
      if (
        !(await confirm({
          message: target
            ? t("confirm-delete-named-prompt", { name: target.name })
            : t("confirm-delete-prompt"),
          confirmBeforeDelete,
        }))
      ) {
        return;
      }
      if (!mountedRef.current || lockEpochRef.current !== startEpoch) return;
      startedMutation = true;
      setLineBusy(true);
      setBanner(null);
      await client.deleteBudgetLine(id);
      if (!mountedRef.current || lockEpochRef.current !== startEpoch) return;
      if (editingLineId === id) resetLineForm();
      await onDataUpdated();
      if (!mountedRef.current || lockEpochRef.current !== startEpoch) return;
      pushToast({ kind: "success", text: t("bgt-line-deleted") });
    } catch (err) {
      if (mountedRef.current && lockEpochRef.current === startEpoch) handleError(err);
    } finally {
      if (lockEpochRef.current === startEpoch) {
        deleteBusyRef.current = false;
        if (startedMutation && mountedRef.current) setLineBusy(false);
      }
    }
  };

  const resetEmpForm = (preservePerson = false) => {
    setEditingEmpId(null);
    setEditingEmpVersion(1);
    if (!preservePerson) {
      setEmpPersonId(activePeople[0]?.id ?? 0);
    }
    setEmpEmployer("");
    setEmpJobTitle("");
    setEmpHiredOn(today || `${year}-01-01`);
    setEmpEndedOn("");
    setEmpWorkPhone("");
    setEmpWorkAddress("");
    setEmpPayAmount("");
    setEmpPayCadence("biweekly");
    setEmpTimesPerYear("");
    setEmpPayBasis("net");
    setEmpIncluded(true);
    setEmpPayrollUrl("");
    setEmpRetUrl("");
    setEmpDeferral("");
    setEmpRetAccountId("");
    setEmpMatchDesc("");
    setEmpMatchPct("");
    setEmpMatchCap("");
    setEmpNotes("");
  };

  const startEditEmp = (emp: EmploymentDto) => {
    setEditingEmpId(emp.id);
    setEditingEmpVersion(emp.version);
    setEmpPersonId(emp.person_id);
    setEmpEmployer(emp.employer_name);
    setEmpJobTitle(emp.job_title ?? "");
    setEmpHiredOn(emp.hired_on);
    setEmpEndedOn(emp.ended_on ?? "");
    setEmpWorkPhone(emp.work_phone ?? "");
    setEmpWorkAddress(emp.work_address ?? "");
    setEmpPayAmount(minorUnitsToEditableString(emp.pay_amount_minor, reportingScale));
    setEmpPayCadence(emp.pay_cadence);
    setEmpTimesPerYear(emp.pay_times_per_year != null ? String(emp.pay_times_per_year) : "");
    setEmpPayBasis(emp.pay_basis);
    setEmpIncluded(emp.included);
    setEmpPayrollUrl(emp.payroll_url ?? "");
    setEmpRetUrl(emp.retirement_plan_url ?? "");
    setEmpDeferral(bpsToEditablePercent(emp.employee_deferral_bps));
    setEmpRetAccountId(emp.retirement_account_id != null ? String(emp.retirement_account_id) : "");
    setEmpMatchDesc(emp.match_description ?? "");
    setEmpMatchPct(bpsToEditablePercent(emp.match_percent_bps));
    setEmpMatchCap(minorUnitsToEditableString(emp.annual_match_cap_minor, reportingScale));
    setEmpNotes(emp.notes ?? "");
  };

  const handleSubmitEmp = async (e: FormEvent) => {
    e.preventDefault();
    if (!empEmployer.trim() || !empHiredOn.trim() || !empPersonId) return;
    const defBps = parsePercentToBps(empDeferral);
    const matchBps = parsePercentToBps(empMatchPct, 1_000_000);
    const parsedEmpTimesPerYear =
      empPayCadence === "times_per_year" ? parseOptionalInt(empTimesPerYear, 1, 366) : null;
    if (
      (defBps !== null && Number.isNaN(defBps)) ||
      (matchBps !== null && Number.isNaN(matchBps)) ||
      parsedEmpTimesPerYear === "INVALID"
    ) {
      setBanner({ kind: "error", text: formatError("invalid_constraint") });
      return;
    }
    const startEpoch = lockEpochRef.current;
    setEmpBusy(true);
    setBanner(null);
    try {
      const payMinor = parseReqMoney(empPayAmount);
      const matchCapMinor = parseOptMoney(empMatchCap);
      const payload = {
        person_id: empPersonId,
        employer_name: empEmployer.trim(),
        job_title: empJobTitle.trim() || null,
        hired_on: empHiredOn.trim(),
        ended_on: empEndedOn.trim() || null,
        work_phone: empWorkPhone.trim() || null,
        work_address: empWorkAddress.trim() || null,
        pay_amount_minor: payMinor,
        pay_cadence: empPayCadence,
        pay_times_per_year: parsedEmpTimesPerYear,
        pay_basis: empPayBasis,
        included: empIncluded,
        payroll_url: empPayrollUrl.trim() || null,
        retirement_plan_url: empRetUrl.trim() || null,
        employee_deferral_bps: defBps,
        retirement_account_id: empRetAccountId ? Number(empRetAccountId) : null,
        match_description: empMatchDesc.trim() || null,
        match_percent_bps: matchBps,
        annual_match_cap_minor: matchCapMinor,
        notes: empNotes.trim() || null,
      };
      if (editingEmpId !== null) {
        const updated = await client.updateEmployment({
          id: editingEmpId,
          expected_version: editingEmpVersion,
          ...payload,
        });
        if (!mountedRef.current || lockEpochRef.current !== startEpoch) return;
        await onDataUpdated();
        if (!mountedRef.current || lockEpochRef.current !== startEpoch) return;
        resetEmpForm();
        pushToast({ kind: "success", text: t("bgt-emp-updated", { name: updated.employer_name }) });
      } else {
        const created = await client.createEmployment(payload);
        if (!mountedRef.current || lockEpochRef.current !== startEpoch) return;
        await onDataUpdated();
        if (!mountedRef.current || lockEpochRef.current !== startEpoch) return;
        resetEmpForm(true);
        pushToast({ kind: "success", text: t("bgt-emp-created", { name: created.employer_name }) });
      }
    } catch (err) {
      if (mountedRef.current && lockEpochRef.current === startEpoch) handleError(err);
    } finally {
      if (mountedRef.current && lockEpochRef.current === startEpoch) setEmpBusy(false);
    }
  };

  const handleDeleteEmp = async (id: number) => {
    if (deleteBusyRef.current) return;
    const startEpoch = lockEpochRef.current;
    deleteBusyRef.current = true;
    let startedMutation = false;
    try {
      const target = view.employments.find((e) => e.id === id);
      if (
        !(await confirm({
          message: target
            ? t("confirm-delete-named-prompt", { name: target.employer_name })
            : t("confirm-delete-prompt"),
          confirmBeforeDelete,
        }))
      ) {
        return;
      }
      if (!mountedRef.current || lockEpochRef.current !== startEpoch) return;
      startedMutation = true;
      setEmpBusy(true);
      setBanner(null);
      await client.deleteEmployment(id);
      if (!mountedRef.current || lockEpochRef.current !== startEpoch) return;
      if (editingEmpId === id) resetEmpForm();
      await onDataUpdated();
      if (!mountedRef.current || lockEpochRef.current !== startEpoch) return;
      pushToast({ kind: "success", text: t("bgt-emp-deleted") });
    } catch (err) {
      if (mountedRef.current && lockEpochRef.current === startEpoch) handleError(err);
    } finally {
      if (lockEpochRef.current === startEpoch) {
        deleteBusyRef.current = false;
        if (startedMutation && mountedRef.current) setEmpBusy(false);
      }
    }
  };

  const handleSaveSplits = async (emp: EmploymentDto) => {
    const startEpoch = lockEpochRef.current;
    const drafts = splitDrafts[emp.id] ?? [];
    setBusySplitEmpId(emp.id);
    setBanner(null);
    try {
      const splits = [];
      for (const s of drafts) {
        if (!s.account_id) continue;
        if (s.split_kind === "remainder") {
          splits.push({
            account_id: s.account_id,
            split_kind: "remainder",
            amount_or_bps: null,
          });
        } else if (s.split_kind === "percent") {
          const bps = parsePercentToBps(s.value);
          if (bps === null || Number.isNaN(bps) || bps <= 0) {
            setBanner({ kind: "error", text: formatError("invalid_constraint") });
            setBusySplitEmpId(null);
            return;
          }
          splits.push({
            account_id: s.account_id,
            split_kind: "percent",
            amount_or_bps: String(bps),
          });
        } else {
          const amt = parseReqMoney(s.value);
          splits.push({
            account_id: s.account_id,
            split_kind: "fixed",
            amount_or_bps: amt,
          });
        }
      }
      const saved = await client.setPayrollSplits({
        employment_id: emp.id,
        splits,
      });
      if (!mountedRef.current || lockEpochRef.current !== startEpoch) return;
      setSplitDrafts((prev) => ({
        ...prev,
        [emp.id]: saved.map((s) => ({
          account_id: s.account_id,
          split_kind: s.split_kind,
          value:
            s.split_kind === "percent"
              ? bpsToEditablePercent(s.amount_or_bps ? Number(s.amount_or_bps) : null)
              : s.split_kind === "fixed"
                ? minorUnitsToEditableString(s.amount_or_bps, reportingScale)
                : "",
        })),
      }));
      await onDataUpdated();
      if (!mountedRef.current || lockEpochRef.current !== startEpoch) return;
      pushToast({ kind: "success", text: t("bgt-split-saved", { name: emp.employer_name }) });
    } catch (err) {
      if (mountedRef.current && lockEpochRef.current === startEpoch) handleError(err);
    } finally {
      if (mountedRef.current && lockEpochRef.current === startEpoch) setBusySplitEmpId(null);
    }
  };

  const resetIncForm = () => {
    setEditingIncId(null);
    setEditingIncVersion(1);
    setIncName("");
    setIncPersonId("");
    setIncAmount("");
    setIncCadence("monthly");
    setIncTimesPerYear("");
    setIncIncluded(true);
    setIncNotes("");
  };

  const handleIncFormExpandedChange = (next: boolean) => {
    if (!next && editingIncId !== null) {
      resetIncForm();
    }
    setIncFormOverride({ epoch: lockEpoch, open: next });
  };

  const startEditInc = (line: IncomeLineDto) => {
    setTab("income");
    setEditingIncId(line.id);
    setIncEditFocusSeq((seq) => seq + 1);
    setEditingIncVersion(line.version);
    setIncName(line.name);
    setIncPersonId(line.person_id != null ? String(line.person_id) : "");
    setIncAmount(minorUnitsToEditableString(line.amount_minor, reportingScale));
    setIncCadence(line.cadence);
    setIncTimesPerYear(line.times_per_year != null ? String(line.times_per_year) : "");
    setIncIncluded(line.included);
    setIncNotes(line.notes ?? "");
  };

  const handleSubmitInc = async (e: FormEvent) => {
    e.preventDefault();
    if (!incName.trim()) return;
    const parsedIncTimesPerYear =
      incCadence === "times_per_year" ? parseOptionalInt(incTimesPerYear, 1, 366) : null;
    if (parsedIncTimesPerYear === "INVALID") {
      setBanner({ kind: "error", text: formatError("invalid_constraint") });
      return;
    }
    const startEpoch = lockEpochRef.current;
    setIncBusy(true);
    setBanner(null);
    try {
      const amountMinor = parseReqMoney(incAmount);
      const payload = {
        name: incName.trim(),
        person_id: incPersonId ? Number(incPersonId) : null,
        amount_minor: amountMinor,
        cadence: incCadence,
        times_per_year: parsedIncTimesPerYear,
        included: incIncluded,
        notes: incNotes.trim() || null,
      };
      if (editingIncId !== null) {
        const updated = await client.updateIncomeLine({
          id: editingIncId,
          expected_version: editingIncVersion,
          ...payload,
        });
        if (!mountedRef.current || lockEpochRef.current !== startEpoch) return;
        await onDataUpdated();
        if (!mountedRef.current || lockEpochRef.current !== startEpoch) return;
        resetIncForm();
        pushToast({ kind: "success", text: t("bgt-inc-updated", { name: updated.name }) });
      } else {
        const created = await client.createIncomeLine(payload);
        if (!mountedRef.current || lockEpochRef.current !== startEpoch) return;
        setIncFormOverride({ epoch: startEpoch, open: true });
        await onDataUpdated();
        if (!mountedRef.current || lockEpochRef.current !== startEpoch) return;
        resetIncForm();
        pushToast({ kind: "success", text: t("bgt-inc-created", { name: created.name }) });
      }
    } catch (err) {
      if (mountedRef.current && lockEpochRef.current === startEpoch) handleError(err);
    } finally {
      if (mountedRef.current && lockEpochRef.current === startEpoch) setIncBusy(false);
    }
  };

  const handleDeleteInc = async (id: number) => {
    if (deleteBusyRef.current) return;
    const startEpoch = lockEpochRef.current;
    deleteBusyRef.current = true;
    let startedMutation = false;
    try {
      const target = view.income_lines.find((l) => l.id === id);
      if (
        !(await confirm({
          message: target
            ? t("confirm-delete-named-prompt", { name: target.name })
            : t("confirm-delete-prompt"),
          confirmBeforeDelete,
        }))
      ) {
        return;
      }
      if (!mountedRef.current || lockEpochRef.current !== startEpoch) return;
      startedMutation = true;
      setIncBusy(true);
      setBanner(null);
      await client.deleteIncomeLine(id);
      if (!mountedRef.current || lockEpochRef.current !== startEpoch) return;
      if (editingIncId === id) resetIncForm();
      await onDataUpdated();
      if (!mountedRef.current || lockEpochRef.current !== startEpoch) return;
      pushToast({ kind: "success", text: t("bgt-inc-deleted") });
    } catch (err) {
      if (mountedRef.current && lockEpochRef.current === startEpoch) handleError(err);
    } finally {
      if (lockEpochRef.current === startEpoch) {
        deleteBusyRef.current = false;
        if (startedMutation && mountedRef.current) setIncBusy(false);
      }
    }
  };

  const loadStoredServiceAccountNumber = (service: ServiceDto) => {
    const stored = (service.account_number ?? "").trim();
    beginEditorSecretLoad(
      client,
      !stored && service.has_account_number
        ? [{ entity: "service", id: service.id, field: "account_number" }]
        : [],
      {
        generation: svcSecretLoadGen,
        epoch: lockEpochRef,
        onLocked: onLockedError,
        apply: (values) => {
          const number = values.account_number;
          if (!number) return;
          setSvcAcctNum((prev) => (prev === "" && !svcClearAcctNumRef.current ? number : prev));
        },
      },
    );
  };

  const resetSvcForm = () => {
    svcSecretLoadGen.current += 1;
    setSheetBillsEditorEpoch(null);
    setEditingSvcId(null);
    setEditingSvcVersion(1);
    setSvcName("");
    setSvcProvider("");
    setSvcAcctNum("");
    setSvcClearAcctNum(false);
    setSvcLast4("");
    setSvcLoginUrl("");
    setSvcLoginUser("");
    setSvcAddress("");
    setSvcPropertyId("");
    setSvcStartedOn("");
    setSvcRateText("");
    setSvcRateDetail("");
    setSvcRateNumeric("");
    setSvcRateLockEnds("");
    setSvcAutopay(false);
    setSvcPayFromId("");
    setSvcAutopayDay("");
    setSvcPrepaidThrough("");
    setSvcUrl("");
    setSvcNotes("");
  };

  const startEditSvc = (svc: ServiceDto) => {
    setTab("bills");
    setActiveBillsForm("service");
    setEditingSvcId(svc.id);
    setEditingSvcVersion(svc.version);
    setSvcName(svc.name);
    setSvcProvider(svc.provider_name);
    setSvcAcctNum(svc.account_number ?? "");
    setSvcClearAcctNum(false);
    svcClearAcctNumRef.current = false;
    loadStoredServiceAccountNumber(svc);
    setSvcLast4(svc.last4 ?? "");
    setSvcLoginUrl(svc.login_url ?? "");
    setSvcLoginUser(svc.login_username ?? "");
    setSvcAddress(svc.service_address ?? "");
    setSvcPropertyId(svc.property_id != null ? String(svc.property_id) : "");
    setSvcStartedOn(svc.started_on ?? "");
    setSvcRateText(svc.rate_text ?? "");
    setSvcRateDetail(svc.rate_detail ?? "");
    setSvcRateNumeric(bpsToEditablePercent(svc.rate_numeric_bps));
    setSvcRateLockEnds(svc.rate_lock_ends_on ?? "");
    setSvcAutopay(svc.autopay);
    setSvcPayFromId(svc.pay_from_account_id != null ? String(svc.pay_from_account_id) : "");
    setSvcAutopayDay(svc.autopay_day != null ? String(svc.autopay_day) : "");
    setSvcPrepaidThrough(svc.prepaid_through ?? "");
    setSvcUrl(svc.url ?? "");
    setSvcNotes(svc.notes ?? "");
  };

  const handleSubmitSvc = async (e: FormEvent) => {
    e.preventDefault();
    if (!svcName.trim() || !svcProvider.trim()) return;
    const rateBps = parsePercentToBps(svcRateNumeric, 1_000_000);
    const parsedAutopayDay = parseOptionalInt(svcAutopayDay, 1, 31);
    if ((rateBps !== null && Number.isNaN(rateBps)) || parsedAutopayDay === "INVALID") {
      setBanner({ kind: "error", text: formatError("invalid_constraint") });
      return;
    }
    const startEpoch = lockEpochRef.current;
    setSvcBusy(true);
    setBanner(null);
    try {
      const payload = {
        name: svcName.trim(),
        provider_name: svcProvider.trim(),
        account_number: svcAcctNum.trim() || null,
        last4: svcLast4.trim() || null,
        login_url: svcLoginUrl.trim() || null,
        login_username: svcLoginUser.trim() || null,
        service_address: svcAddress.trim() || null,
        property_id: svcPropertyId ? Number(svcPropertyId) : null,
        started_on: svcStartedOn.trim() || null,
        rate_text: svcRateText.trim() || null,
        rate_detail: svcRateDetail.trim() || null,
        rate_numeric_bps: rateBps,
        rate_lock_ends_on: svcRateLockEnds.trim() || null,
        autopay: svcAutopay,
        pay_from_account_id: svcPayFromId ? Number(svcPayFromId) : null,
        autopay_day: parsedAutopayDay,
        prepaid_through: svcPrepaidThrough.trim() || null,
        url: svcUrl.trim() || null,
        notes: svcNotes.trim() || null,
      };
      if (editingSvcId !== null) {
        const updated = await client.updateService({
          id: editingSvcId,
          expected_version: editingSvcVersion,
          clear_account_number: svcClearAcctNum,
          ...payload,
        });
        if (!mountedRef.current || lockEpochRef.current !== startEpoch) return;
        secretActions.hide({
          entity: "service",
          id: editingSvcId,
          field: "account_number",
        });
        await onDataUpdated();
        if (!mountedRef.current || lockEpochRef.current !== startEpoch) return;
        resetSvcForm();
        pushToast({ kind: "success", text: t("bgt-svc-updated", { name: updated.name }) });
      } else {
        const created = await client.createService(payload);
        if (!mountedRef.current || lockEpochRef.current !== startEpoch) return;
        await onDataUpdated();
        if (!mountedRef.current || lockEpochRef.current !== startEpoch) return;
        resetSvcForm();
        pushToast({ kind: "success", text: t("bgt-svc-created", { name: created.name }) });
      }
    } catch (err) {
      if (mountedRef.current && lockEpochRef.current === startEpoch) handleError(err);
    } finally {
      if (mountedRef.current && lockEpochRef.current === startEpoch) setSvcBusy(false);
    }
  };

  const handleDeleteSvc = async (id: number) => {
    if (deleteBusyRef.current) return;
    const startEpoch = lockEpochRef.current;
    deleteBusyRef.current = true;
    let startedMutation = false;
    try {
      const target = view.services.find((s) => s.id === id);
      if (
        !(await confirm({
          message: target
            ? t("confirm-delete-named-prompt", { name: target.name })
            : t("confirm-delete-prompt"),
          confirmBeforeDelete,
        }))
      ) {
        return;
      }
      if (!mountedRef.current || lockEpochRef.current !== startEpoch) return;
      startedMutation = true;
      setSvcBusy(true);
      setBanner(null);
      await client.deleteService(id);
      if (!mountedRef.current || lockEpochRef.current !== startEpoch) return;
      if (editingSvcId === id) resetSvcForm();
      await onDataUpdated();
      if (!mountedRef.current || lockEpochRef.current !== startEpoch) return;
      pushToast({ kind: "success", text: t("bgt-svc-deleted") });
    } catch (err) {
      if (mountedRef.current && lockEpochRef.current === startEpoch) handleError(err);
    } finally {
      if (lockEpochRef.current === startEpoch) {
        deleteBusyRef.current = false;
        if (startedMutation && mountedRef.current) setSvcBusy(false);
      }
    }
  };

  const employmentSection = (
    <>
            {/* Employment form & list */}
            <LedgerWriteForm
              className="nw-chart-card"
              onSubmit={(e) => void handleSubmitEmp(e)}
              data-testid="budget-employment-form"
            >
              <strong>
                {editingEmpId !== null ? t("bgt-emp-edit-title") : t("bgt-emp-add-title")}
              </strong>
              <span className="field-hint">{t("bgt-emp-multi-hint")}</span>
              <div className="inv-detail-editor inv-detail-editor--flush">
                <div className="field-group">
                  <label htmlFor="bgt-emp-person">{t("bgt-emp-person")}</label>
                  <select
                    id="bgt-emp-person"
                    value={empPersonId}
                    onChange={(e) => setEmpPersonId(Number(e.target.value))}
                  >
                    {activePeople.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.preferred_name}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="field-group">
                  <label htmlFor="bgt-emp-employer">{t("bgt-emp-employer")}</label>
                  <input
                    id="bgt-emp-employer"
                    type="text"
                    required
                    value={empEmployer}
                    onChange={(e) => setEmpEmployer(e.target.value)}
                  />
                </div>
                <div className="field-group">
                  <label htmlFor="bgt-emp-title">{t("bgt-emp-job-title")}</label>
                  <input
                    id="bgt-emp-title"
                    type="text"
                    value={empJobTitle}
                    onChange={(e) => setEmpJobTitle(e.target.value)}
                  />
                </div>
                <div className="field-group">
                  <label htmlFor="bgt-emp-hired">{t("bgt-emp-hired-on")}</label>
                  <DateInputWithToday
                    id="bgt-emp-hired"
                    required
                    today={today}
                    disabled={empBusy}
                    value={empHiredOn}
                    onChange={setEmpHiredOn}
                  />
                </div>
                <div className="field-group">
                  <label htmlFor="bgt-emp-ended">{t("bgt-emp-ended-on")}</label>
                  <DateInputWithToday
                    id="bgt-emp-ended"
                    today={today}
                    disabled={empBusy}
                    value={empEndedOn}
                    onChange={setEmpEndedOn}
                  />
                </div>
                <div className="field-group">
                  <label htmlFor="bgt-emp-amount">{t("bgt-emp-pay-amount")}</label>
                  <input
                    id="bgt-emp-amount"
                    type="text"
                    required
                    value={empPayAmount}
                    onChange={(e) => setEmpPayAmount(e.target.value)}
                  />
                </div>
                <div className="field-group">
                  <label htmlFor="bgt-emp-cadence">{t("bgt-emp-pay-cadence")}</label>
                  <select
                    id="bgt-emp-cadence"
                    value={empPayCadence}
                    onChange={(e) => setEmpPayCadence(e.target.value)}
                  >
                    {BUDGET_CADENCES.map((c) => (
                      <option key={c.code} value={c.code}>
                        {t(c.labelKey)}
                      </option>
                    ))}
                  </select>
                </div>
                {empPayCadence === "times_per_year" && (
                  <div className="field-group">
                    <label htmlFor="bgt-emp-tpy">{t("bgt-line-times-per-year")}</label>
                    <input
                      id="bgt-emp-tpy"
                      type="number"
                      min={1}
                      max={366}
                      value={empTimesPerYear}
                      onChange={(e) => setEmpTimesPerYear(e.target.value)}
                    />
                  </div>
                )}
                <div className="field-group">
                  <label htmlFor="bgt-emp-basis">{t("bgt-emp-pay-basis")}</label>
                  <select
                    id="bgt-emp-basis"
                    value={empPayBasis}
                    onChange={(e) => setEmpPayBasis(e.target.value)}
                  >
                    {PAY_BASES.map((b) => (
                      <option key={b.code} value={b.code}>
                        {t(b.labelKey)}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="field-group">
                  <label htmlFor="bgt-emp-payroll-url">{t("bgt-emp-payroll-url")}</label>
                  <input
                    id="bgt-emp-payroll-url"
                    type="url"
                    placeholder="https://..."
                    value={empPayrollUrl}
                    onChange={(e) => setEmpPayrollUrl(e.target.value)}
                  />
                </div>
                <div className="field-group">
                  <label htmlFor="bgt-emp-ret-url">{t("bgt-emp-ret-url")}</label>
                  <input
                    id="bgt-emp-ret-url"
                    type="url"
                    placeholder="https://..."
                    value={empRetUrl}
                    onChange={(e) => setEmpRetUrl(e.target.value)}
                  />
                </div>
                <div className="field-group">
                  <label htmlFor="bgt-emp-deferral">{t("bgt-emp-deferral")}</label>
                  <input
                    id="bgt-emp-deferral"
                    type="text"
                    value={empDeferral}
                    onChange={(e) => setEmpDeferral(e.target.value)}
                  />
                </div>
                <div className="field-group">
                  <label htmlFor="bgt-emp-ret-acct">{t("bgt-emp-ret-account")}</label>
                  <select
                    id="bgt-emp-ret-acct"
                    value={empRetAccountId}
                    onChange={(e) => setEmpRetAccountId(e.target.value)}
                  >
                    <option value="">{t("lp-loan-linked-none")}</option>
                    {openAccounts.map((a) => (
                      <option key={a.id} value={String(a.id)}>
                        {a.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="field-group">
                  <label htmlFor="bgt-emp-match-desc">{t("bgt-emp-match-desc")}</label>
                  <input
                    id="bgt-emp-match-desc"
                    type="text"
                    value={empMatchDesc}
                    onChange={(e) => setEmpMatchDesc(e.target.value)}
                  />
                </div>
                <div className="field-group">
                  <label htmlFor="bgt-emp-match-pct">{t("bgt-emp-match-pct")}</label>
                  <input
                    id="bgt-emp-match-pct"
                    type="text"
                    value={empMatchPct}
                    onChange={(e) => setEmpMatchPct(e.target.value)}
                  />
                </div>
                <div className="field-group">
                  <label htmlFor="bgt-emp-match-cap">{t("bgt-emp-match-cap")}</label>
                  <input
                    id="bgt-emp-match-cap"
                    type="text"
                    value={empMatchCap}
                    onChange={(e) => setEmpMatchCap(e.target.value)}
                  />
                </div>
                <label className="checkbox-row">
                  <input
                    type="checkbox"
                    checked={empIncluded}
                    onChange={(e) => setEmpIncluded(e.target.checked)}
                  />
                  <span>{t("bgt-line-included")}</span>
                </label>
                <div className="btn-row">
                  {editingEmpId !== null && (
                    <button type="button" className="btn-subtle" disabled={empBusy} onClick={() => resetEmpForm()}>
                      {t("dialog-cancel")}
                    </button>
                  )}
                  <button type="submit" className="btn-primary" disabled={empBusy} aria-busy={empBusy || undefined}>
                    {t("dialog-save")}
                  </button>
                </div>
              </div>
            </LedgerWriteForm>

            {employmentInScope.length === 0 ? (
              <EmptyState message={t(selectedPersonId === null ? "bgt-emp-empty" : "bgt-employment-person-empty")} />
            ) : (
              employmentInScope.map((emp) => {
                const splits = splitDrafts[emp.id] ?? [];
                return (
                  <article
                    key={emp.id}
                    className="inv-card"
                    data-testid={`budget-emp-row-${emp.id}`}
                    data-search-record={`employment:${emp.id}`}
                    onContextMenu={(e) => {
                      const entries: ContextMenuEntry[] = [
                        {
                          id: "edit",
                          requiresWrite: true,
                          label: t("ctx-edit"),
                          onSelect: () => startEditEmp(emp),
                        },
                      ];
                      if (emp.payroll_url) {
                        const url = emp.payroll_url;
                        entries.push({
                          id: "open-login",
                          label: t("ctx-open-login"),
                          onSelect: () => void handleOpenExternalUrl(url),
                        });
                      }
                      entries.push(
                        {
                          id: "copy",
                          label: t("ctx-copy"),
                          onSelect: () => {
                            void copyPlainText(
                              maskAmounts
                                ? `${emp.employer_name} (${emp.person_name})`
                                : `${emp.employer_name} (${emp.person_name}): ${formatMoney(emp.effective_monthly_minor, reportingCurrency, reportingScale)}`,
                            );
                          },
                        },
                        { id: "div-del", kind: "divider" },
                        {
                          id: "delete",
                          requiresWrite: true,
                          label: t("ctx-delete"),
                          danger: true,
                          disabled: empBusy,
                          onSelect: () => handleDeleteEmp(emp.id),
                        },
                      );
                      openContextMenu(e, entries);
                    }}
                  >
                    <div className="inv-card-header">
                      <div className="row-wrap">
                        <strong>{emp.employer_name}</strong>
                        <span className="tag-badge">{emp.person_name}</span>
                        {emp.job_title && <span className="tag-badge">{emp.job_title}</span>}
                        <span className="tag-badge">{localizeCadence(emp.pay_cadence)}</span>
                        {!emp.counts_this_month && (
                          <span className="status-badge status-badge--unknown">
                            {t("bgt-emp-inactive-month")}
                          </span>
                        )}
                      </div>
                      <div className="btn-row">
                        <LedgerWriteButton type="button" className="btn-sm" onClick={() => startEditEmp(emp)}>
                          {t("lp-prop-edit-btn")}
                        </LedgerWriteButton>
                        <LedgerWriteButton
                          type="button"
                          className="btn-sm btn-danger"
                          disabled={empBusy}
                          onClick={() => void handleDeleteEmp(emp.id)}
                        >
                          {t("nw-action-delete")}
                        </LedgerWriteButton>
                      </div>
                    </div>

                    <div className="inv-amounts-row">
                      <div>
                        <div className="metric-label">{t("bgt-emp-pay-amount")}</div>
                        <MaskedMoneyValue
                          as="div"
                          valueMinor={emp.pay_amount_minor}
                          currency={reportingCurrency}
                          scale={reportingScale}
                          maskAmounts={maskAmounts}
                        />
                      </div>
                      <div>
                        <div className="metric-label">{t("bgt-line-effective-monthly")}</div>
                        <MaskedMoneyValue
                          as="div"
                          valueMinor={emp.effective_monthly_minor}
                          currency={reportingCurrency}
                          scale={reportingScale}
                          maskAmounts={maskAmounts}
                          className="mono-num text-strong"
                        />
                      </div>
                      {emp.employee_deferral_bps != null && (
                        <div>
                          <div className="metric-label">{t("bgt-emp-deferral")}</div>
                          <MaskedPercentValue
                            as="div"
                            value={formatBpsPercent(emp.employee_deferral_bps)}
                            maskAmounts={maskAmounts}
                          />
                        </div>
                      )}
                    </div>

                    {/* Ordered Payroll Deposit Splits */}
                    <div className="inv-detail-editor" data-testid={`budget-emp-splits-${emp.id}`}>
                      <div style={{ width: "100%", display: "flex", flexDirection: "column", gap: "8px" }}>
                        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "8px" }}>
                          <strong>{t("bgt-splits-title")}</strong>
                          <div className="btn-row">
                            <LedgerWriteButton
                              type="button"
                              className="btn-sm"
                              onClick={() =>
                                setSplitDrafts((prev) => ({
                                  ...prev,
                                  [emp.id]: [
                                    ...(prev[emp.id] ?? []),
                                    {
                                      account_id: openCashAccounts[0]?.id ?? 0,
                                      split_kind: "remainder",
                                      value: "",
                                    },
                                  ],
                                }))
                              }
                            >
                              {t("bgt-split-add")}
                            </LedgerWriteButton>
                            <LedgerWriteButton
                              type="button"
                              className="btn-sm btn-primary"
                              disabled={busySplitEmpId === emp.id}
                              onClick={() => void handleSaveSplits(emp)}
                            >
                              {t("bgt-split-save")}
                            </LedgerWriteButton>
                          </div>
                        </div>
                        {emp.splits.length > 0 && (
                          <div className="field-hint" data-testid={`budget-emp-splits-summary-${emp.id}`}>
                            {emp.splits.map((s, idx) => (
                              <span key={`${s.position}-${s.account_id}-${idx}`}>
                                {idx > 0 && " → "}
                                {s.position}. {s.account_name} (
                                {s.split_kind === "remainder" ? (
                                  t("bgt-split-kind-remainder")
                                ) : s.split_kind === "percent" ? (
                                  <MaskedPercentValue
                                    value={formatBpsPercent(
                                      s.amount_or_bps ? Number(s.amount_or_bps) : 0,
                                    )}
                                    maskAmounts={maskAmounts}
                                  />
                                ) : (
                                  <MaskedMoneyValue
                                    valueMinor={s.amount_or_bps ?? "0"}
                                    currency={reportingCurrency}
                                    scale={reportingScale}
                                    maskAmounts={maskAmounts}
                                  />
                                )}
                                )
                              </span>
                            ))}
                          </div>
                        )}
                        {splits.length === 0 ? (
                          <span className="field-hint">{t("bgt-splits-empty")}</span>
                        ) : (
                          splits.map((sp, idx) => (
                            <div key={idx} className="quotes-form-inline">
                              <LedgerWriteSelect
                                aria-label={`${t("bgt-split-account")} ${idx + 1}`}
                                value={sp.account_id}
                                onChange={(e) =>
                                  setSplitDrafts((prev) => ({
                                    ...prev,
                                    [emp.id]: (prev[emp.id] ?? []).map((x, i) =>
                                      i === idx ? { ...x, account_id: Number(e.target.value) } : x,
                                    ),
                                  }))
                                }
                              >
                                {openCashAccounts.map((a) => (
                                  <option key={a.id} value={a.id}>
                                    {a.name}
                                  </option>
                                ))}
                              </LedgerWriteSelect>
                              <LedgerWriteSelect
                                aria-label={`${t("bgt-split-kind")} ${idx + 1}`}
                                value={sp.split_kind}
                                onChange={(e) =>
                                  setSplitDrafts((prev) => ({
                                    ...prev,
                                    [emp.id]: (prev[emp.id] ?? []).map((x, i) =>
                                      i === idx ? { ...x, split_kind: e.target.value } : x,
                                    ),
                                  }))
                                }
                              >
                                {SPLIT_KINDS.map((sk) => (
                                  <option key={sk.code} value={sk.code}>
                                    {t(sk.labelKey)}
                                  </option>
                                ))}
                              </LedgerWriteSelect>
                              {sp.split_kind !== "remainder" && (
                                <LedgerWriteInput
                                  type="text"
                                  className={maskAmounts && sp.split_kind === "fixed" ? "amount-masked" : undefined}
                                  aria-label={`${t("bgt-split-value")} ${idx + 1}`}
                                  placeholder={
                                    sp.split_kind === "fixed" &&
                                    noPeekInput.isHidden(`bgt-split-${emp.id}-${idx}`)
                                      ? "••••"
                                      : undefined
                                  }
                                  value={
                                    sp.split_kind === "fixed" &&
                                    noPeekInput.isHidden(`bgt-split-${emp.id}-${idx}`)
                                      ? ""
                                      : sp.value
                                  }
                                  onChange={(e) => {
                                    if (sp.split_kind === "fixed") {
                                      noPeekInput.markEdited(`bgt-split-${emp.id}-${idx}`);
                                    }
                                    setSplitDrafts((prev) => ({
                                      ...prev,
                                      [emp.id]: (prev[emp.id] ?? []).map((x, i) =>
                                        i === idx ? { ...x, value: e.target.value } : x,
                                      ),
                                    }));
                                  }}
                                />
                              )}
                              <LedgerWriteButton
                                type="button"
                                className="btn-sm"
                                disabled={idx === 0}
                                onClick={() =>
                                  setSplitDrafts((prev) => {
                                    const arr = [...(prev[emp.id] ?? [])];
                                    const tmp = arr[idx - 1]!;
                                    arr[idx - 1] = arr[idx]!;
                                    arr[idx] = tmp;
                                    return { ...prev, [emp.id]: arr };
                                  })
                                }
                              >
                                {t("bgt-split-up")}
                              </LedgerWriteButton>
                              <LedgerWriteButton
                                type="button"
                                className="btn-sm"
                                disabled={idx === splits.length - 1}
                                onClick={() =>
                                  setSplitDrafts((prev) => {
                                    const arr = [...(prev[emp.id] ?? [])];
                                    const tmp = arr[idx + 1]!;
                                    arr[idx + 1] = arr[idx]!;
                                    arr[idx] = tmp;
                                    return { ...prev, [emp.id]: arr };
                                  })
                                }
                              >
                                {t("bgt-split-down")}
                              </LedgerWriteButton>
                              <LedgerWriteButton
                                type="button"
                                className="btn-sm btn-subtle"
                                onClick={() =>
                                  setSplitDrafts((prev) => ({
                                    ...prev,
                                    [emp.id]: (prev[emp.id] ?? []).filter((_, i) => i !== idx),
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

    </>
  );

  const visibleCount = tab === "bills" ? filteredInScopeCount
    : filteredIncomeLines.length + employmentInScope.length;

  return (
    <section className="screen-shell screen-shell--fixed" data-testid="budget-screen">
      <ScreenHeader
        collapsible
        compactSummary={
          <>
            <span className="tag-badge">{formatBudgetMonthLabel(currentYm, locale)}</span>
            <span className="tag-badge">{t(periodMode === "monthly" ? "budget-period-monthly" : "budget-period-annualized")}</span>
            <span className="tag-badge">{t(tab === "bills" ? "bgt-tab-bills" : "bgt-tab-income")}</span>
            <span className="tag-badge">{t("register-row-count", { count: visibleCount })}</span>
            <HeaderSummaryAmount
              label={t(periodMode === "monthly" ? "budget-kpi-net-cashflow" : "budget-kpi-annual-net-cashflow")}
              getMinor={() => computeBudgetCashflowKpis(
                view, reportingCurrency, reportingScale, periodMode,
              ).surplusMinor.toString()}
              currency={reportingCurrency}
              scale={reportingScale}
              maskAmounts={maskAmounts}
            />
          </>
        }
        title={t("bgt-title")}
        subtitle={t("bgt-subtitle")}
        actions={
          <div className="row-wrap">
            <CollapsibleHeaderSection>
              <div
                className="month-stepper"
                role="group"
                aria-label={t("budget-month-stepper-aria")}
                data-testid="budget-month-stepper"
              >
                <button
                  type="button"
                  className="month-stepper-btn"
                  onClick={() => stepMonth(-1)}
                  aria-label={t("budget-month-prev")}
                  title={t("budget-month-prev")}
                  data-testid="budget-month-prev"
                >
                  <span aria-hidden="true">&lsaquo;</span> {t("budget-month-prev")}
                </button>
                <span className="month-stepper-label" data-testid="budget-month-label">
                  {formatBudgetMonthLabel(currentYm, locale)}
                </span>
                <div className="month-stepper-pickers">
                  <YearStepperInput
                    min={MIN_BUDGET_YEAR}
                    max={MAX_BUDGET_YEAR}
                    value={year}
                    ariaLabel={t("bgt-year-label")}
                    onCommit={(next) => onChangeMonth(next, month)}
                  />
                  <select
                    className="month-stepper-month"
                    aria-label={t("bgt-month-label")}
                    value={month}
                    onChange={(e) => onChangeMonth(year, Number(e.target.value))}
                  >
                    {Array.from({ length: 12 }, (_, i) => i + 1).map((m) => (
                      <option key={m} value={m}>
                        {String(m).padStart(2, "0")}
                      </option>
                    ))}
                  </select>
                </div>
                <button
                  type="button"
                  className="month-stepper-btn"
                  onClick={() => stepMonth(1)}
                  aria-label={t("budget-month-next")}
                  title={t("budget-month-next")}
                  data-testid="budget-month-next"
                >
                  {t("budget-month-next")} <span aria-hidden="true">&rsaquo;</span>
                </button>
                <button
                  type="button"
                  className="month-stepper-current"
                  onClick={() => {
                    if (todayYm) applyMonthYm(todayYm);
                  }}
                  disabled={isCurrentMonth || !todayYm}
                  aria-label={t("budget-month-current")}
                  title={t("budget-month-current")}
                  data-testid="budget-month-current"
                >
                  {t("budget-month-current")}
                </button>
              </div>
              {view.month_start && view.month_end && (
                <span className="field-hint mono-num" data-testid="budget-period-range">
                  {t("bgt-period-range", {
                    start: formatDate(view.month_start),
                    end: formatDate(view.month_end),
                  })}
                </span>
              )}
            </CollapsibleHeaderSection>
            {onChangeViewMode && (
              <ViewModeToggle
                mode={viewMode}
                onChange={onChangeViewMode}
                testId="budget-view-mode"
              />
            )}
          </div>
        }
      />

      <StatusBanner banner={banner} onDismiss={() => setBanner(null)} testId="budget-banner" />

      <CollapsibleHeaderSection>
        <BudgetCashflowKpiStrip
          summary={view}
          reportingCurrency={reportingCurrency}
          reportingScale={reportingScale}
          maskAmounts={maskAmounts}
          periodMode={periodMode}
          onChangePeriodMode={setPeriodMode}
        />

        <BudgetCategoryBreakdown
          lines={view.lines}
          reportingCurrency={reportingCurrency}
          reportingScale={reportingScale}
          maskAmounts={maskAmounts}
        />

        {/* Headline figures + Annualized view alongside Stated annual after-tax income */}
        <div className="nw-chart-card" data-testid="budget-headlines">
          <div className="footer-metrics">
            <div className="metric-item" data-testid="budget-income-monthly">
              <span className="metric-label">{t("bgt-headline-income")}</span>
              <MaskedMoneyValue
                valueMinor={view.income_monthly_minor}
                currency={reportingCurrency}
                scale={reportingScale}
                maskAmounts={maskAmounts}
                className="metric-value"
              />
            </div>
            <div className="metric-item" data-testid="budget-bills-monthly">
              <span className="metric-label">{t("bgt-headline-bills")}</span>
              <MaskedMoneyValue
                valueMinor={view.bills_monthly_minor}
                currency={reportingCurrency}
                scale={reportingScale}
                maskAmounts={maskAmounts}
                className="metric-value"
              />
            </div>
            <div className="metric-item" data-testid="budget-after-bills-monthly">
              <span className="metric-label">{t("bgt-headline-after-bills")}</span>
              <MaskedMoneyValue
                valueMinor={view.after_bills_monthly_minor}
                currency={reportingCurrency}
                scale={reportingScale}
                maskAmounts={maskAmounts}
                className="metric-value"
              />
            </div>
            <div className="metric-item" data-testid="budget-spending-monthly">
              <span className="metric-label">{t("bgt-headline-spending")}</span>
              <MaskedMoneyValue
                valueMinor={view.spending_monthly_minor}
                currency={reportingCurrency}
                scale={reportingScale}
                maskAmounts={maskAmounts}
                className="metric-value"
              />
              <span className="field-hint">{t("bgt-headline-spending-note")}</span>
            </div>
            <div className="metric-item" data-testid="budget-after-spending-monthly">
              <span className="metric-label">{t("bgt-headline-after-spending")}</span>
              <MaskedMoneyValue
                valueMinor={view.after_spending_monthly_minor}
                currency={reportingCurrency}
                scale={reportingScale}
                maskAmounts={maskAmounts}
                className="metric-value"
              />
            </div>
          </div>

          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "flex-end",
              gap: "16px",
              flexWrap: "wrap",
              paddingTop: "8px",
              borderTop: "1px solid var(--separator)",
            }}
          >
            <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
              <strong>{t("bgt-annualized-title")}</strong>
              <div className="footer-metrics">
                <div className="metric-item" data-testid="budget-annualized-income">
                  <span className="metric-label">{t("bgt-annualized-income")}</span>
                  <MaskedMoneyValue
                    valueMinor={view.annualized_income_minor}
                    currency={reportingCurrency}
                    scale={reportingScale}
                    maskAmounts={maskAmounts}
                    className="metric-value"
                  />
                </div>
                <div className="metric-item" data-testid="budget-annualized-bills">
                  <span className="metric-label">{t("bgt-annualized-bills")}</span>
                  <MaskedMoneyValue
                    valueMinor={view.annualized_bills_minor}
                    currency={reportingCurrency}
                    scale={reportingScale}
                    maskAmounts={maskAmounts}
                    className="metric-value"
                  />
                </div>
                <div className="metric-item" data-testid="budget-annualized-after-bills">
                  <span className="metric-label">{t("bgt-annualized-after-bills")}</span>
                  <MaskedMoneyValue
                    valueMinor={view.annualized_after_bills_minor}
                    currency={reportingCurrency}
                    scale={reportingScale}
                    maskAmounts={maskAmounts}
                    className="metric-value"
                  />
                </div>
                <div className="metric-item" data-testid="budget-annualized-spending">
                  <span className="metric-label">{t("bgt-annualized-spending")}</span>
                  <MaskedMoneyValue
                    valueMinor={view.annualized_spending_minor}
                    currency={reportingCurrency}
                    scale={reportingScale}
                    maskAmounts={maskAmounts}
                    className="metric-value"
                  />
                </div>
              </div>
            </div>

            <div className="metric-item" data-testid="budget-stated-income">
              <div className="row-wrap">
                <span className="metric-label">{t("bgt-stated-income-label")}</span>
                <button
                  ref={statedButtonRef}
                  type="button"
                  className="btn-sm btn-subtle"
                  aria-label={t("bgt-stated-income-edit")}
                  aria-expanded={statedEditVersion !== null}
                  onClick={() => {
                    if (statedBusy) return;
                    if (statedEditVersion !== null) {
                      closeStatedIncome();
                      return;
                    }
                    setStatedIncomeInput(
                      minorUnitsToEditableString(view.stated_annual_after_tax_income_minor, reportingScale),
                    );
                    setStatedEditVersion(view.budget_settings_version);
                  }}
                >
                  {t("ctx-edit")}
                </button>
              </div>
              {statedEditVersion === null ? (
                view.stated_annual_after_tax_income_minor == null ? (
                  <span>{t("bgt-stated-income-not-set")}</span>
                ) : (
                  <MaskedMoneyValue
                    valueMinor={view.stated_annual_after_tax_income_minor}
                    currency={reportingCurrency}
                    scale={reportingScale}
                    maskAmounts={maskAmounts}
                    className="metric-value"
                  />
                )
              ) : (
                <LedgerWriteForm
                  className="quotes-form-inline"
                  onSubmit={(e) => void handleSaveStatedIncome(e)}
                  onKeyDown={(e) => {
                    if (e.key === "Escape" && !statedBusy) {
                      e.preventDefault();
                      e.stopPropagation();
                      closeStatedIncome();
                    }
                  }}
                  data-testid="budget-stated-income-form"
                >
                  <div className="field-group">
                    <label htmlFor="bgt-stated-income">{t("bgt-stated-income-label")}</label>
                    <input
                      ref={statedInputRef}
                      id="bgt-stated-income"
                      type="text"
                      inputMode="decimal"
                      value={statedIncomeInput}
                      disabled={statedBusy}
                      onChange={(e) => setStatedIncomeInput(e.target.value)}
                    />
                    <span className="field-hint">{t("bgt-stated-income-note")}</span>
                  </div>
                  <button type="button" className="btn-sm btn-subtle" disabled={statedBusy} onClick={closeStatedIncome}>
                    {t("dialog-cancel")}
                  </button>
                  <button type="submit" className="btn-primary btn-sm" disabled={statedBusy} aria-busy={statedBusy || undefined}>
                    {t("bgt-stated-income-save")}
                  </button>
                </LedgerWriteForm>
              )}
            </div>
          </div>
        </div>

      </CollapsibleHeaderSection>

      {tab === "bills" && selectedPersonId !== null && (
        <div className="screen-filter-bar" data-testid="bgt-household-scope-badge">
          <span className="tag-badge">{t("bgt-household-scope")}</span>
        </div>
      )}

      {/* Sub-tabs: recurring bills and utilities | income and employment */}
      <TabBar
        ariaLabel={t("bgt-title")}
        activeTab={tab}
        tabs={[
          {
            id: "bills" as const,
            label: t("bgt-tab-bills"),
            count: unifiedBillsCount,
            testId: "budget-tab-bills",
          },
          {
            id: "income" as const,
            label: t("bgt-tab-income"),
            count: employmentInScope.length + incomeInScope.length,
            testId: "budget-tab-income",
          },
        ]}
        onSelect={setTab}
      />

      <div className="nw-scroll">
        {tab === "bills" && (
          <>
            <CollapsibleHeaderSection>
              <div className="screen-filter-bar" data-testid="budget-bills-toolbar">
                <FilterPillBar
                  ariaLabel={t("bgt-tab-bills")}
                  value={billsFilter}
                  onChange={(next) => {
                    setBillsFilter(next);
                    if (next === "bills") {
                      setActiveBillsForm("line");
                    } else if (next === "services") {
                      setActiveBillsForm("service");
                    }
                  }}
                  options={[
                    {
                      id: "all" as const,
                      label: t("bgt-filter-all"),
                      count: unifiedBillsCount,
                      testId: "bgt-filter-all",
                    },
                    {
                      id: "bills" as const,
                      label: t("bgt-filter-bills"),
                      count: view.lines.length,
                      testId: "bgt-filter-bills",
                    },
                    {
                      id: "services" as const,
                      label: t("bgt-filter-services"),
                      count: view.services.length,
                      testId: "bgt-filter-services",
                    },
                  ]}
                />
                <div className="btn-row">
                  <LedgerWriteButton
                    type="button"
                    className={activeBillsForm === "line" ? "btn-sm btn-primary" : "btn-sm"}
                    data-testid="bgt-add-bill-btn"
                    onClick={() => {
                      setActiveBillsForm("line");
                      setLineFormOverride({ epoch: lockEpoch, open: true });
                      setSheetBillsEditorEpoch(lockEpoch);
                    }}
                  >
                    {t("bgt-add-bill-btn")}
                  </LedgerWriteButton>
                  <LedgerWriteButton
                    type="button"
                    className={activeBillsForm === "service" ? "btn-sm btn-primary" : "btn-sm"}
                    data-testid="bgt-add-service-btn"
                    onClick={() => {
                      setActiveBillsForm("service");
                      setSheetBillsEditorEpoch(lockEpoch);
                    }}
                  >
                    {t("bgt-add-service-btn")}
                  </LedgerWriteButton>
                </div>
              </div>

              <BudgetBillsTimelineStrip
                bills={view.lines}
                timeline={upcomingBillsTimeline}
                today={today}
                reportingCurrency={reportingCurrency}
                reportingScale={reportingScale}
                selectedWindow={dueWindowFilter}
                onToggleWindow={handleToggleDueWindow}
                maskAmounts={maskAmounts}
              />

              {hasAnyBillsOrServices && (
                <div className="budget-bills-filter-bar" data-testid="budget-bills-filter-bar">
                  <div className="budget-bills-filter-controls">
                    <div className="register-quick-search-wrap">
                      <input
                        type="search"
                        className={
                          billsSearchQuery
                            ? "register-quick-search-input register-quick-search-input--has-clear"
                            : "register-quick-search-input"
                        }
                        value={billsSearchQuery}
                        placeholder={t("budget-bills-search-placeholder")}
                        aria-label={t("budget-bills-search-placeholder")}
                        data-testid="budget-bills-search"
                        data-screen-filter-input="true"
                        onChange={(e) => setBillsSearchQuery(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Escape" && billsSearchQuery) {
                            e.preventDefault();
                            e.stopPropagation();
                            setBillsSearchQuery("");
                          }
                        }}
                      />
                      {billsSearchQuery && (
                        <button
                          type="button"
                          className="register-quick-search-clear"
                          aria-label={t("budget-bills-search-clear")}
                          title={t("budget-bills-search-clear")}
                          data-testid="budget-bills-search-clear"
                          onClick={() => setBillsSearchQuery("")}
                        >
                          &times;
                        </button>
                      )}
                    </div>

                    <div
                      className="budget-filter-group"
                      role="group"
                      aria-label={t("budget-filter-cadence-aria")}
                      data-testid="budget-cadence-filter"
                    >
                      {(
                        [
                          { id: "all", labelKey: "budget-filter-cadence-all" },
                          { id: "monthly", labelKey: "budget-filter-cadence-monthly" },
                          { id: "annual", labelKey: "budget-filter-cadence-annual" },
                          { id: "other", labelKey: "budget-filter-cadence-other" },
                        ] as const
                      ).map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          className={
                            cadenceFilter === opt.id
                              ? "sub-filter-pill sub-filter-pill--active"
                              : "sub-filter-pill"
                          }
                          aria-pressed={cadenceFilter === opt.id}
                          data-testid={`budget-cadence-${opt.id}`}
                          onClick={() => setCadenceFilter(opt.id)}
                        >
                          {t(opt.labelKey)}
                        </button>
                      ))}
                    </div>

                    <div
                      className="budget-filter-group"
                      role="group"
                      aria-label={t("budget-filter-autopay-aria")}
                      data-testid="budget-autopay-filter"
                    >
                      <button
                        type="button"
                        className={
                          autopayFilter === "all"
                            ? "sub-filter-pill sub-filter-pill--active"
                            : "sub-filter-pill"
                        }
                        aria-pressed={autopayFilter === "all"}
                        data-testid="budget-autopay-all"
                        onClick={() => setAutopayFilter("all")}
                      >
                        {t("budget-filter-autopay-all")}
                      </button>
                      <button
                        type="button"
                        className={
                          autopayFilter === "auto"
                            ? "sub-filter-pill sub-filter-pill--active"
                            : "sub-filter-pill"
                        }
                        aria-pressed={autopayFilter === "auto"}
                        data-testid="budget-autopay-auto"
                        onClick={() => setAutopayFilter("auto")}
                      >
                        {t("budget-filter-autopay-auto")}
                      </button>
                      <button
                        type="button"
                        className={
                          autopayFilter === "manual"
                            ? "sub-filter-pill sub-filter-pill--active"
                            : "sub-filter-pill"
                        }
                        aria-pressed={autopayFilter === "manual"}
                        data-testid="budget-autopay-manual"
                        onClick={() => setAutopayFilter("manual")}
                      >
                        <span>{t("budget-filter-autopay-manual")}</span>
                        <span
                          className="budget-manual-badge mono-num"
                          data-testid="budget-autopay-manual-count"
                        >
                          {manualPayCount}
                        </span>
                      </button>
                    </div>
                  </div>

                  {hasActiveBillsFilters && (
                    <div className="budget-bills-filter-meta">
                      <span className="budget-bills-count mono-num" data-testid="budget-bills-count">
                        {t("budget-bills-showing-count", {
                          shown: filteredInScopeCount,
                          total: totalInScopeCount,
                        })}
                      </span>
                      <button
                        type="button"
                        className="btn-sm"
                        data-testid="budget-bills-clear-filters"
                        onClick={clearBillsFilters}
                      >
                        {t("budget-bills-clear-filters")}
                      </button>
                    </div>
                  )}
                </div>
              )}
            </CollapsibleHeaderSection>
            {(viewMode === "boxes" || sheetBillsEditorEpoch === lockEpoch) && (
              <>
                {activeBillsForm === "line" ? (
            <CollapsibleFormCard
              title={editingLineId !== null ? t("bgt-line-edit-title") : t("bgt-line-add-title")}
              toggleLabel={lineFormExpanded ? t("bgt-form-hide") : t("bgt-add-bill-btn")}
              badgeText={editingLineId !== null ? t("collapsible-editing-badge") : undefined}
              expanded={lineFormExpanded}
              onExpandedChange={handleLineFormExpandedChange}
              testId="budget-line-form-card"
              toggleTestId="toggle-add-bill-form"
              lockEpoch={lockEpoch}
              autoFocusFirstInput={true}
              focusRequestKey={editingLineId !== null ? lineEditFocusSeq : 0}
            >
            <LedgerWriteForm
              onSubmit={(e) => void handleSubmitLine(e)}
              data-testid="budget-line-form"
            >
              <div className="inv-detail-editor inv-detail-editor--flush">
                <div className="field-group">
                  <label htmlFor="bgt-line-name">{t("bgt-line-name")}</label>
                  <input
                    id="bgt-line-name"
                    type="text"
                    required
                    value={lineName}
                    onChange={(e) => setLineName(e.target.value)}
                  />
                </div>
                <div className="field-group">
                  <label htmlFor="bgt-line-amount">{t("bgt-line-amount")}</label>
                  <input
                    id="bgt-line-amount"
                    type="text"
                    required
                    value={lineAmount}
                    onChange={(e) => setLineAmount(e.target.value)}
                  />
                </div>
                <div className="field-group">
                  <label htmlFor="bgt-line-amount-kind">{t("bgt-line-amount-kind")}</label>
                  <select
                    id="bgt-line-amount-kind"
                    value={lineAmountKind}
                    onChange={(e) => setLineAmountKind(e.target.value)}
                  >
                    {AMOUNT_KINDS.map((k) => (
                      <option key={k.code} value={k.code}>
                        {t(k.labelKey)}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="field-group">
                  <label htmlFor="bgt-line-cadence">{t("bgt-line-cadence")}</label>
                  <select
                    id="bgt-line-cadence"
                    value={lineCadence}
                    onChange={(e) => setLineCadence(e.target.value)}
                  >
                    {BUDGET_CADENCES.map((c) => (
                      <option key={c.code} value={c.code}>
                        {t(c.labelKey)}
                      </option>
                    ))}
                  </select>
                </div>
                {lineCadence === "times_per_year" && (
                  <div className="field-group">
                    <label htmlFor="bgt-line-tpy">{t("bgt-line-times-per-year")}</label>
                    <input
                      id="bgt-line-tpy"
                      type="number"
                      min={1}
                      max={366}
                      value={lineTimesPerYear}
                      onChange={(e) => setLineTimesPerYear(e.target.value)}
                    />
                  </div>
                )}
                <div className="field-group">
                  <label htmlFor="bgt-line-category">{t("bgt-line-category")}</label>
                  <input
                    id="bgt-line-category"
                    type="text"
                    list="bgt-category-options"
                    required
                    value={lineCategory}
                    onChange={(e) => setLineCategory(e.target.value)}
                  />
                  <datalist id="bgt-category-options">
                    {CATEGORY_SUGGESTIONS.map((cat) => (
                      <option key={cat} value={cat} />
                    ))}
                  </datalist>
                </div>
                <div className="field-group">
                  <label htmlFor="bgt-line-tag">{t("bgt-line-tag")}</label>
                  <select
                    id="bgt-line-tag"
                    value={lineTag}
                    onChange={(e) => setLineTag(e.target.value)}
                  >
                    <option value="">{t("lp-loan-linked-none")}</option>
                    {BUDGET_TAGS.map((tg) => (
                      <option key={tg.code} value={tg.code}>
                        {t(tg.labelKey)}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="field-group">
                  <label htmlFor="bgt-line-due-rule">{t("bgt-line-due-rule")}</label>
                  <select
                    id="bgt-line-due-rule"
                    value={lineDueRule}
                    onChange={(e) => setLineDueRule(e.target.value)}
                  >
                    <option value="">{t("lp-loan-linked-none")}</option>
                    {DUE_RULES.map((d) => (
                      <option key={d.code} value={d.code}>
                        {t(d.labelKey)}
                      </option>
                    ))}
                  </select>
                </div>
                {lineDueRule === "day_of_month" && (
                  <div className="field-group">
                    <label htmlFor="bgt-line-due-day">{t("bgt-line-due-day")}</label>
                    <input
                      id="bgt-line-due-day"
                      type="number"
                      min={1}
                      max={31}
                      value={lineDueDay}
                      onChange={(e) => setLineDueDay(e.target.value)}
                    />
                  </div>
                )}
                {lineDueRule === "date" && (
                  <div className="field-group">
                    <label htmlFor="bgt-line-due-date">{t("bgt-line-due-date")}</label>
                    <DateInputWithToday
                      id="bgt-line-due-date"
                      today={today}
                      disabled={lineBusy}
                      value={lineDueDate}
                      onChange={setLineDueDate}
                    />
                  </div>
                )}
                <div className="field-group">
                  <label htmlFor="bgt-line-prepaid">{t("bgt-line-prepaid-through")}</label>
                  <DateInputWithToday
                    id="bgt-line-prepaid"
                    today={today}
                    disabled={lineBusy}
                    value={linePrepaidThrough}
                    onChange={setLinePrepaidThrough}
                  />
                </div>
                <div className="field-group">
                  <label htmlFor="bgt-line-payfrom">{t("bgt-line-pay-from")}</label>
                  <select
                    id="bgt-line-payfrom"
                    value={linePayFromId}
                    onChange={(e) => setLinePayFromId(e.target.value)}
                  >
                    <option value="">{t("lp-loan-linked-none")}</option>
                    {openAccounts.map((a) => (
                      <option key={a.id} value={String(a.id)}>
                        {a.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="field-group">
                  <label htmlFor="bgt-line-url">{t("bgt-line-url")}</label>
                  <input
                    id="bgt-line-url"
                    type="url"
                    placeholder="https://..."
                    value={lineUrl}
                    onChange={(e) => setLineUrl(e.target.value)}
                  />
                </div>
                <div className="field-group">
                  <label htmlFor="bgt-line-link-kind">{t("bgt-line-link-kind")}</label>
                  <select
                    id="bgt-line-link-kind"
                    value={lineLinkKind}
                    onChange={(e) => {
                      const nextKind = e.target.value;
                      setLineLinkKind(nextKind);
                      if (lineLinkedAccountId) {
                        const allowed = linkableAccountsForKind(nextKind);
                        if (!allowed.some((a) => String(a.id) === lineLinkedAccountId)) {
                          setLineLinkedAccountId("");
                        }
                      }
                    }}
                  >
                    <option value="">{t("lp-loan-linked-none")}</option>
                    {LINK_KINDS.map((lk) => (
                      <option key={lk.code} value={lk.code}>
                        {t(lk.labelKey)}
                      </option>
                    ))}
                  </select>
                </div>
                {(lineLinkKind === "loan" ||
                  lineLinkKind === "card_payoff" ||
                  lineLinkKind === "retirement_education") && (
                  <div className="field-group">
                    <label htmlFor="bgt-line-linked-account">{t("bgt-line-linked-account")}</label>
                    <select
                      id="bgt-line-linked-account"
                      value={lineLinkedAccountId}
                      onChange={(e) => setLineLinkedAccountId(e.target.value)}
                    >
                      <option value="">{t("lp-loan-linked-none")}</option>
                      {linkableAccountsForKind(lineLinkKind).map((a) => (
                        <option key={a.id} value={String(a.id)}>
                          {a.name}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
                {(lineLinkKind === "property_hoa" || lineLinkKind === "property_tax") && (
                  <div className="field-group">
                    <label htmlFor="bgt-line-linked-prop">{t("bgt-line-linked-property")}</label>
                    <select
                      id="bgt-line-linked-prop"
                      value={lineLinkedPropertyId}
                      onChange={(e) => setLineLinkedPropertyId(e.target.value)}
                    >
                      <option value="">{t("lp-loan-linked-none")}</option>
                      {properties.map((p) => (
                        <option key={p.id} value={String(p.id)}>
                          {p.nickname}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
                {lineLinkKind === "service" && (
                  <div className="field-group">
                    <label htmlFor="bgt-line-linked-svc">{t("bgt-line-linked-service")}</label>
                    <select
                      id="bgt-line-linked-svc"
                      value={lineLinkedServiceId}
                      onChange={(e) => setLineLinkedServiceId(e.target.value)}
                    >
                      <option value="">{t("lp-loan-linked-none")}</option>
                      {view.services.map((s) => (
                        <option key={s.id} value={String(s.id)}>
                          {s.name}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
                {lineLinkKind === "policy" && (
                  <div className="field-group">
                    <span>{t("bgt-line-linked-policies")}</span>
                    <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
                      {policies.map((pol) => {
                        const checked = lineLinkedPolicyIds.includes(pol.id);
                        return (
                          <label key={pol.id} className="checkbox-row">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={(e) =>
                                setLineLinkedPolicyIds((prev) =>
                                  e.target.checked
                                    ? [...new Set([...prev, pol.id])]
                                    : prev.filter((id) => id !== pol.id),
                                )
                              }
                            />
                            <span>
                              {pol.carrier_name} ({pol.policy_type})
                            </span>
                          </label>
                        );
                      })}
                    </div>
                  </div>
                )}
                {lineLinkKind === "tax_year" && (
                  <div className="field-group">
                    <label htmlFor="bgt-line-tax-year">{t("bgt-line-linked-tax-year")}</label>
                    <input
                      id="bgt-line-tax-year"
                      type="number"
                      value={lineLinkedTaxYear}
                      onChange={(e) => setLineLinkedTaxYear(e.target.value)}
                    />
                  </div>
                )}
                <div className="field-group">
                  <label htmlFor="bgt-line-notes">{t("col-notes")}</label>
                  <input
                    id="bgt-line-notes"
                    type="text"
                    value={lineNotes}
                    onChange={(e) => setLineNotes(e.target.value)}
                  />
                </div>
                <label className="checkbox-row">
                  <input
                    type="checkbox"
                    checked={lineIncluded}
                    onChange={(e) => setLineIncluded(e.target.checked)}
                  />
                  <span>{t("bgt-line-included")}</span>
                </label>
                <label className="checkbox-row">
                  <input
                    type="checkbox"
                    checked={lineAutopay}
                    onChange={(e) => setLineAutopay(e.target.checked)}
                  />
                  <span>{t("bgt-line-autopay")}</span>
                </label>
                <div className="btn-row">
                  {editingLineId !== null && (
                    <button type="button" className="btn-subtle" disabled={lineBusy} onClick={resetLineForm}>
                      {t("dialog-cancel")}
                    </button>
                  )}
                  <button type="submit" className="btn-primary" disabled={lineBusy} aria-busy={lineBusy || undefined}>
                    {t("dialog-save")}
                  </button>
                </div>
              </div>
            </LedgerWriteForm>
            </CollapsibleFormCard>
                ) : (
            <LedgerWriteForm
              className="nw-chart-card"
              onSubmit={(e) => void handleSubmitSvc(e)}
              data-testid="budget-service-form"
            >
              <strong>
                {editingSvcId !== null ? t("bgt-svc-edit-title") : t("bgt-svc-add-title")}
              </strong>
              <div className="inv-detail-editor inv-detail-editor--flush">
                <div className="field-group">
                  <label htmlFor="bgt-svc-name">{t("bgt-svc-name")}</label>
                  <input
                    id="bgt-svc-name"
                    type="text"
                    required
                    value={svcName}
                    onChange={(e) => setSvcName(e.target.value)}
                  />
                </div>
                <div className="field-group">
                  <label htmlFor="bgt-svc-provider">{t("bgt-svc-provider")}</label>
                  <input
                    id="bgt-svc-provider"
                    type="text"
                    required
                    value={svcProvider}
                    onChange={(e) => setSvcProvider(e.target.value)}
                  />
                </div>
                <div className="field-group">
                  <label htmlFor="bgt-svc-acct">{t("bgt-svc-account-number-input")}</label>
                  <PasswordInput
                    id="bgt-svc-acct"
                    showCapsLock={false}
                    inputClassName="mono-num"
                    autoComplete="off"
                    disabled={svcBusy}
                    lockEpoch={lockEpoch}
                    value={svcAcctNum}
                    onChange={(next) => {
                      setSvcAcctNum(next);
                      svcClearAcctNumRef.current = false;
                      setSvcClearAcctNum(false);
                    }}
                  />
                  {editingSvcId !== null && (
                    <label className="checkbox-row">
                      <input
                        type="checkbox"
                        checked={svcClearAcctNum}
                        onChange={(e) => {
                          svcClearAcctNumRef.current = e.target.checked;
                          setSvcClearAcctNum(e.target.checked);
                        }}
                      />
                      <span>{t("bgt-svc-account-number-clear")}</span>
                    </label>
                  )}
                </div>
                <div className="field-group">
                  <label htmlFor="bgt-svc-last4">{t("col-last4")}</label>
                  <input
                    id="bgt-svc-last4"
                    type="text"
                    value={svcLast4}
                    onChange={(e) => setSvcLast4(e.target.value)}
                  />
                </div>
                <div className="field-group">
                  <label htmlFor="bgt-svc-prop">{t("bgt-svc-property")}</label>
                  <select
                    id="bgt-svc-prop"
                    value={svcPropertyId}
                    onChange={(e) => setSvcPropertyId(e.target.value)}
                  >
                    <option value="">{t("lp-loan-linked-none")}</option>
                    {properties.map((p) => (
                      <option key={p.id} value={String(p.id)}>
                        {p.nickname}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="field-group">
                  <label htmlFor="bgt-svc-started">{t("bgt-svc-started-on")}</label>
                  <DateInputWithToday
                    id="bgt-svc-started"
                    today={today}
                    disabled={svcBusy}
                    value={svcStartedOn}
                    onChange={setSvcStartedOn}
                  />
                </div>
                <div className="field-group">
                  <label htmlFor="bgt-svc-rate-text">{t("bgt-svc-rate-text")}</label>
                  <input
                    id="bgt-svc-rate-text"
                    type="text"
                    value={svcRateText}
                    onChange={(e) => setSvcRateText(e.target.value)}
                  />
                </div>
                <div className="field-group">
                  <label htmlFor="bgt-svc-rate-lock">{t("bgt-svc-rate-lock-ends")}</label>
                  <DateInputWithToday
                    id="bgt-svc-rate-lock"
                    today={today}
                    disabled={svcBusy}
                    value={svcRateLockEnds}
                    onChange={setSvcRateLockEnds}
                  />
                </div>
                <div className="field-group">
                  <label htmlFor="bgt-svc-prepaid">{t("bgt-line-prepaid-through")}</label>
                  <DateInputWithToday
                    id="bgt-svc-prepaid"
                    today={today}
                    disabled={svcBusy}
                    value={svcPrepaidThrough}
                    onChange={setSvcPrepaidThrough}
                  />
                </div>
                <div className="field-group">
                  <label htmlFor="bgt-svc-url">{t("bgt-svc-url")}</label>
                  <input
                    id="bgt-svc-url"
                    type="url"
                    placeholder="https://..."
                    value={svcUrl}
                    onChange={(e) => setSvcUrl(e.target.value)}
                  />
                </div>
                <div className="field-group">
                  <label htmlFor="bgt-svc-payfrom">{t("bgt-line-pay-from")}</label>
                  <select
                    id="bgt-svc-payfrom"
                    value={svcPayFromId}
                    onChange={(e) => setSvcPayFromId(e.target.value)}
                  >
                    <option value="">{t("lp-loan-linked-none")}</option>
                    {openAccounts.map((a) => (
                      <option key={a.id} value={String(a.id)}>
                        {a.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="field-group">
                  <label htmlFor="bgt-svc-apday">{t("bgt-svc-autopay-day")}</label>
                  <input
                    id="bgt-svc-apday"
                    type="number"
                    min={1}
                    max={31}
                    value={svcAutopayDay}
                    onChange={(e) => setSvcAutopayDay(e.target.value)}
                  />
                </div>
                <label className="checkbox-row">
                  <input
                    type="checkbox"
                    checked={svcAutopay}
                    onChange={(e) => setSvcAutopay(e.target.checked)}
                  />
                  <span>{t("bgt-line-autopay")}</span>
                </label>
                <div className="btn-row">
                  {editingSvcId !== null && (
                    <button type="button" className="btn-subtle" disabled={svcBusy} onClick={resetSvcForm}>
                      {t("dialog-cancel")}
                    </button>
                  )}
                  <button type="submit" className="btn-primary" disabled={svcBusy} aria-busy={svcBusy || undefined}>
                    {t("dialog-save")}
                  </button>
                </div>
              </div>
            </LedgerWriteForm>
                )}

                {viewMode === "spreadsheet" && activeBillsForm === "service" && (
                  <button type="button" className="btn-sm btn-subtle" onClick={resetSvcForm}>
                    {t("settings-close")}
                  </button>
                )}
              </>
            )}
            {viewMode === "spreadsheet" ? (
              <div data-testid="budget-spreadsheet-wrap">
                <BudgetSpreadsheet
                  lockEpoch={lockEpoch}
                  client={client}
                  lines={filteredLines}
                  services={
                    billsFilter === "services" ? filteredServices : filteredUnlinkedServices
                  }
                  filterKind={billsFilter}
                  query={headerCollapsed ? billsSearchQuery : undefined}
                  onQueryChange={headerCollapsed ? setBillsSearchQuery : undefined}
                  totalCount={totalInScopeCount}
                  emptyMessage={totalInScopeCount === 0
                    ? t(billsFilter === "services" ? "bgt-svc-empty" : billsFilter === "bills" ? "bgt-lines-empty" : "bgt-unified-empty")
                    : hasActiveBillsFilters ? t("budget-bills-empty-filtered") : undefined}
                  today={today}
                  reportingCurrency={reportingCurrency}
                  reportingScale={reportingScale}
                  maskAmounts={maskAmounts}
                  enterAdvancesRow={enterAdvancesRow}
                  onDataUpdated={onDataUpdated}
                  onLockedError={onLockedError}
                  onBanner={setBanner}
                  onEditLine={(line) => {
                    startEditLine(line);
                    setSheetBillsEditorEpoch(lockEpoch);
                  }}
                  onDeleteLine={handleDeleteLine}
                  onEditService={(svc) => {
                    startEditSvc(svc);
                    setSheetBillsEditorEpoch(lockEpoch);
                  }}
                  onDeleteService={handleDeleteSvc}
                />
              </div>
            ) : (
              <>
            {billsFilter !== "services" && filteredLines.map((line) => {
              const linkedSvc =
                line.linked_service_id != null
                  ? servicesById.get(line.linked_service_id)
                  : undefined;
              const linkedSvcSecretReq = linkedSvc
                ? {
                    entity: "service" as const,
                    id: linkedSvc.id,
                    field: "account_number",
                  }
                : null;
              return (
                <article
                  key={line.id}
                  className="inv-card"
                  data-testid={`budget-line-row-${line.id}`}
                  data-search-record={`budget_line:${line.id}`}
                  onContextMenu={(e) => {
                    const entries: ContextMenuEntry[] = [
                      {
                        id: "edit",
                        requiresWrite: true,
                        label: t("ctx-edit"),
                        onSelect: () => startEditLine(line),
                      },
                      {
                        id: "copy",
                        label: t("ctx-copy"),
                        onSelect: () => {
                          void copyPlainText(
                            maskAmounts
                              ? line.name
                              : `${line.name}: ${formatMoney(line.amount_minor, reportingCurrency, reportingScale)}`,
                          );
                        },
                      },
                      { id: "div-del", kind: "divider" },
                      {
                        id: "delete",
                        requiresWrite: true,
                        label: t("ctx-delete"),
                        danger: true,
                        onSelect: () => handleDeleteLine(line.id),
                      },
                    ];
                    openContextMenu(e, entries);
                  }}
                >
                  <div className="inv-card-header">
                    <div className="row-wrap">
                      <strong>{line.name}</strong>
                      <span className="tag-badge">{line.category}</span>
                      <span className="tag-badge">{localizeCadence(line.cadence)}</span>
                      {linkedSvc && (
                        <span className="tag-badge">{linkedSvc.provider_name}</span>
                      )}
                      {(linkedSvc?.last4?.trim() || linkedSvc?.account_number?.trim()) && (
                        <Last4CopyPill
                          last4={linkedSvc.last4}
                          fullNumber={linkedSvc.account_number}
                          privacyMode={maskAmounts}
                          accountName={linkedSvc.name}
                          lockEpoch={lockEpoch}
                          compact
                          testId={`budget-linked-svc-pill-${line.id}`}
                        />
                      )}
                      {line.autopay && (
                        <span className="tag-badge">{t("bgt-line-autopay")}</span>
                      )}
                      {line.tag && (
                        <span className="tag-badge" data-testid={`budget-line-tag-${line.id}`}>
                          {localizeTag(line.tag)}
                        </span>
                      )}
                      {line.link_kind && (
                        <span className="tag-badge">{localizeLinkKind(line.link_kind)}</span>
                      )}
                      {!line.included && (
                        <span
                          className="status-badge status-badge--unknown"
                          data-testid={`budget-line-excluded-${line.id}`}
                        >
                          {t("bgt-line-badge-excluded")}
                        </span>
                      )}
                      {line.prepaid_skips_this_month && line.effective_prepaid_through && (
                        <span
                          className="status-badge status-badge--aging"
                          data-testid={`budget-line-prepaid-${line.id}`}
                        >
                          {t("bgt-line-prepaid-skip-badge", {
                            date: formatDate(line.effective_prepaid_through),
                          })}
                        </span>
                      )}
                    </div>
                    <div className="btn-row">
                      {(line.url || linkedSvc?.url) && (
                        <button
                          type="button"
                          className="btn-sm btn-subtle"
                          onClick={() => void handleOpenExternalUrl((line.url || linkedSvc?.url)!)}
                        >
                          {t("bgt-link-open")}
                        </button>
                      )}
                      <LedgerWriteButton
                        type="button"
                        className="btn-sm"
                        onClick={() => startEditLine(line)}
                      >
                        {t("lp-prop-edit-btn")}
                      </LedgerWriteButton>
                      <LedgerWriteButton
                        type="button"
                        className="btn-sm btn-danger"
                        disabled={lineBusy}
                        onClick={() => void handleDeleteLine(line.id)}
                      >
                        {t("nw-action-delete")}
                      </LedgerWriteButton>
                    </div>
                  </div>

                  <div className="inv-amounts-row">
                    <div>
                      <div className="metric-label">{t("bgt-line-amount")}</div>
                      <MaskedMoneyValue
                        as="div"
                        valueMinor={line.amount_minor}
                        currency={reportingCurrency}
                        scale={reportingScale}
                        maskAmounts={maskAmounts}
                      />
                    </div>
                    <div>
                      <div className="metric-label">{t("bgt-line-monthly-share")}</div>
                      <MaskedMoneyValue
                        as="div"
                        valueMinor={line.monthly_share_minor}
                        currency={reportingCurrency}
                        scale={reportingScale}
                        maskAmounts={maskAmounts}
                        testId={`budget-line-monthly-${line.id}`}
                      />
                    </div>
                    <div>
                      <div className="metric-label">{t("bgt-line-effective-monthly")}</div>
                      <MaskedMoneyValue
                        as="div"
                        valueMinor={line.effective_monthly_minor}
                        currency={reportingCurrency}
                        scale={reportingScale}
                        maskAmounts={maskAmounts}
                        className="mono-num text-strong"
                        testId={`budget-line-effective-${line.id}`}
                      />
                    </div>
                    {line.payoff_target_date && (
                      <div data-testid={`budget-line-payoff-target-${line.id}`}>
                        <span className="status-badge status-badge--fresh">
                          {t("bgt-line-payoff-target-live", {
                            date: formatDate(line.payoff_target_date),
                          })}
                        </span>
                      </div>
                    )}
                    {line.link_kind === "tax_year" && line.tax_months_left != null && (
                      <div data-testid={`budget-line-tax-summary-${line.id}`}>
                        <span className="status-badge status-badge--unknown">
                          {line.tax_remaining_due_minor != null && maskAmounts ? (
                            <MaskedValue
                              value={t("bgt-line-tax-summary", {
                                remaining: formatMoney(
                                  line.tax_remaining_due_minor,
                                  reportingCurrency,
                                  reportingScale,
                                ),
                                months: line.tax_months_left,
                              })}
                              dotsText={t("bgt-line-tax-summary", {
                                remaining: "••••",
                                months: line.tax_months_left,
                              })}
                              masked={true}
                            />
                          ) : (
                            t("bgt-line-tax-summary", {
                              remaining:
                                line.tax_remaining_due_minor != null
                                  ? formatMoney(
                                      line.tax_remaining_due_minor,
                                      reportingCurrency,
                                      reportingScale,
                                    )
                                  : t("tax-unknown"),
                              months: line.tax_months_left,
                            })
                          )}
                        </span>
                      </div>
                    )}
                  </div>

                  {(line.linked_service_started_on ||
                    line.linked_service_rate_text ||
                    line.linked_service_rate_lock_ends_on) && (
                    <div className="field-hint">
                      {line.linked_service_rate_text && (
                        <>
                          <MaskedValue
                            value={line.linked_service_rate_text}
                            masked={maskAmounts}
                          />
                          {" · "}
                        </>
                      )}
                      {line.linked_service_started_on && (
                        <span>
                          {t("bgt-svc-started-on")}: {formatDate(line.linked_service_started_on)} ·{" "}
                        </span>
                      )}
                      {line.linked_service_rate_lock_ends_on && (
                        <span>
                          {t("bgt-svc-rate-lock-ends")}:{" "}
                          {formatDate(line.linked_service_rate_lock_ends_on)}
                        </span>
                      )}
                    </div>
                  )}

                  {linkedSvc && linkedSvcSecretReq && (
                    <SecretFieldControl
                      boxed={true}
                      layout="inline"
                      label={t("bgt-svc-account-number")}
                      hasSecret={linkedSvc.has_account_number}
                      unmaskedValue={!maskAmounts ? (linkedSvc.account_number ?? null) : null}
                      maskedDisplay={
                        maskAmounts && linkedSvc.last4?.trim()
                          ? `••••${linkedSvc.last4.trim()}`
                          : undefined
                      }
                      isRevealed={secretActions.isRevealed(linkedSvcSecretReq)}
                      revealedValue={secretActions.getValue(linkedSvcSecretReq)}
                      valueTestId={`svc-secret-${linkedSvc.id}`}
                      revealTestId={`reveal-svc-secret-${linkedSvc.id}`}
                      revealBusy={secretActions.isRevealBusy(linkedSvcSecretReq)}
                      copyBusy={secretActions.isCopyBusy(linkedSvcSecretReq)}
                      copiedSecondsLeft={secretActions.copiedSecondsLeftFor(linkedSvcSecretReq)}
                      revealedSecondsLeft={secretActions.revealedSecondsLeftFor(linkedSvcSecretReq)}
                      onToggleReveal={() => void secretActions.toggleReveal(linkedSvcSecretReq)}
                      onCopy={() => void secretActions.copySecret(linkedSvcSecretReq)}
                    />
                  )}

                  {!maskAmounts && line.source_differs && line.source_monthly_minor && (
                    <StatusBanner
                      banner={{
                        kind: "warning",
                        text: t("bgt-line-source-differs", {
                          sourceLabel: line.source_label ?? "",
                          sourceMonthly: maskAmounts ? "••••" : formatMoney(
                            line.source_monthly_minor,
                            reportingCurrency,
                            reportingScale,
                          ),
                          lineMonthly: maskAmounts ? "••••" : formatMoney(
                            line.monthly_share_minor,
                            reportingCurrency,
                            reportingScale,
                          ),
                        }),
                      }}
                      role="alert"
                      testId={`budget-line-source-differs-${line.id}`}
                      actions={
                        <LedgerWriteButton
                          type="button"
                          className="btn-sm btn-primary"
                          disabled={lineBusy}
                          onClick={() => void handleCopyFromSource(line)}
                        >
                          {t("bgt-line-copy-source")}
                        </LedgerWriteButton>
                      }
                    />
                  )}
                </article>
              );
            })}

            {billsFilter !== "bills" &&
              (billsFilter === "services" ? filteredServices : filteredUnlinkedServices).map((svc) => {
                const secretReq = {
                  entity: "service" as const,
                  id: svc.id,
                  field: "account_number",
                };
                return (
                  <article
                    key={svc.id}
                    className="inv-card"
                    data-testid={`budget-svc-row-${svc.id}`}
                    data-search-record={`service:${svc.id}`}
                    onContextMenu={(e) => {
                      const entries: ContextMenuEntry[] = [
                        {
                          id: "edit",
                          requiresWrite: true,
                          label: t("ctx-edit"),
                          onSelect: () => startEditSvc(svc),
                        },
                      ];
                      if (svc.url || svc.login_url) {
                        const url = (svc.url || svc.login_url)!;
                        entries.push({
                          id: "open-link",
                          label: svc.url ? t("bgt-link-open") : t("ctx-open-login"),
                          onSelect: () => handleOpenExternalUrl(url),
                        });
                      }
                      entries.push({
                        id: "copy",
                        label: t("ctx-copy"),
                        onSelect: () => {
                          void copyPlainText(`${svc.name} (${svc.provider_name})`);
                        },
                      });
                      entries.push({ id: "div-del", kind: "divider" });
                      entries.push({
                        id: "delete",
                        requiresWrite: true,
                        label: t("ctx-delete"),
                        danger: true,
                        onSelect: () => handleDeleteSvc(svc.id),
                      });
                      openContextMenu(e, entries);
                    }}
                  >
                    <div className="inv-card-header">
                      <div className="row-wrap">
                        <strong>{svc.name}</strong>
                        <span className="tag-badge">{svc.provider_name}</span>
                        {(svc.last4?.trim() || svc.account_number?.trim()) && (
                          <Last4CopyPill
                            last4={svc.last4}
                            fullNumber={svc.account_number}
                            privacyMode={maskAmounts}
                            accountName={svc.name}
                            lockEpoch={lockEpoch}
                            compact
                            testId={`budget-svc-pill-${svc.id}`}
                          />
                        )}
                        {svc.rate_text && (
                          <MaskedValue
                            value={svc.rate_text}
                            masked={maskAmounts}
                            className="tag-badge"
                          />
                        )}
                        {svc.rate_lock_ends_on && (
                          <span className="tag-badge">
                            {t("bgt-svc-rate-lock-ends")}: {formatDate(svc.rate_lock_ends_on)}
                          </span>
                        )}
                        {svc.prepaid_through && (
                          <span className="status-badge status-badge--aging">
                            {t("bgt-line-prepaid-through")}: {formatDate(svc.prepaid_through)}
                          </span>
                        )}
                        {svc.autopay && (
                          <span className="tag-badge">{t("bgt-line-autopay")}</span>
                        )}
                      </div>
                      <div className="btn-row">
                        {(svc.url || svc.login_url) && (
                          <button
                            type="button"
                            className="btn-sm btn-subtle"
                            onClick={() => void handleOpenExternalUrl((svc.url || svc.login_url)!)}
                          >
                            {svc.url ? t("bgt-link-open") : t("register-open-login")}
                          </button>
                        )}
                        <LedgerWriteButton type="button" className="btn-sm" onClick={() => startEditSvc(svc)}>
                          {t("lp-prop-edit-btn")}
                        </LedgerWriteButton>
                        <LedgerWriteButton
                          type="button"
                          className="btn-sm btn-danger"
                          disabled={svcBusy}
                          onClick={() => void handleDeleteSvc(svc.id)}
                        >
                          {t("nw-action-delete")}
                        </LedgerWriteButton>
                      </div>
                    </div>

                    <SecretFieldControl
                      boxed={true}
                      layout="inline"
                      label={t("bgt-svc-account-number")}
                      hasSecret={svc.has_account_number}
                      unmaskedValue={!maskAmounts ? (svc.account_number ?? null) : null}
                      maskedDisplay={
                        maskAmounts && svc.last4?.trim() ? `••••${svc.last4.trim()}` : undefined
                      }
                      isRevealed={secretActions.isRevealed(secretReq)}
                      revealedValue={secretActions.getValue(secretReq)}
                      valueTestId={`svc-secret-${svc.id}`}
                      revealTestId={`reveal-svc-secret-${svc.id}`}
                      revealBusy={secretActions.isRevealBusy(secretReq)}
                      copyBusy={secretActions.isCopyBusy(secretReq)}
                      copiedSecondsLeft={secretActions.copiedSecondsLeftFor(secretReq)}
                      revealedSecondsLeft={secretActions.revealedSecondsLeftFor(secretReq)}
                      onToggleReveal={() => void secretActions.toggleReveal(secretReq)}
                      onCopy={() => void secretActions.copySecret(secretReq)}
                    />
                  </article>
                );
              })}

            {totalInScopeCount === 0 ? (
              <EmptyState
                message={billsFilter === "services" ? t("bgt-svc-empty") : t("bgt-lines-empty")}
              />
            ) : filteredInScopeCount === 0 && hasActiveBillsFilters ? (
              <EmptyState
                compact={true}
                variant="filtered"
                testId="budget-bills-empty-filtered"
                message={t("budget-bills-empty-filtered")}
                actionLabel={t("budget-bills-clear-filters")}
                onAction={clearBillsFilters}
                actionTestId="budget-bills-empty-clear"
              />
            ) : null}
              </>
            )}
          </>
        )}

        {tab === "income" && (
          <>
            <CollapsibleHeaderSection>
              {incomeInScope.length > 0 && (
                <div className="budget-bills-filter-bar" data-testid="budget-income-filter-bar">
                  <div className="budget-bills-filter-controls">
                    <div className="register-quick-search-wrap">
                      <input
                        type="search"
                        className={
                          incomeSearchQuery
                            ? "register-quick-search-input register-quick-search-input--has-clear"
                            : "register-quick-search-input"
                        }
                        value={incomeSearchQuery}
                        placeholder={t("budget-income-search-placeholder")}
                        aria-label={t("budget-income-search-placeholder")}
                        data-testid="budget-income-search-input"
                        data-screen-filter-input="true"
                        onChange={(e) => setIncomeSearchQuery(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Escape" && incomeSearchQuery) {
                            e.preventDefault();
                            e.stopPropagation();
                            setIncomeSearchQuery("");
                          }
                        }}
                      />
                      {incomeSearchQuery && (
                        <button
                          type="button"
                          className="register-quick-search-clear"
                          aria-label={t("budget-income-search-clear")}
                          title={t("budget-income-search-clear")}
                          data-testid="budget-income-search-clear"
                          onClick={() => setIncomeSearchQuery("")}
                        >
                          &times;
                        </button>
                      )}
                    </div>

                    <div
                      className="budget-filter-group"
                      role="group"
                      aria-label={t("budget-income-cadence-aria")}
                      data-testid="budget-income-cadence-filter"
                    >
                      <button
                        type="button"
                        className={
                          incomeCadenceFilter === "all"
                            ? "sub-filter-pill sub-filter-pill--active"
                            : "sub-filter-pill"
                        }
                        aria-pressed={incomeCadenceFilter === "all"}
                        data-testid="budget-income-cadence-all"
                        onClick={() => setIncomeCadenceFilter("all")}
                      >
                        <span>{t("budget-filter-cadence-all")}</span>
                        <span className="sub-filter-count mono-num">
                          {incomeCadenceCounts.total}
                        </span>
                      </button>
                      {incomeCadenceCounts.populated.map((item) => (
                        <button
                          key={item.cadence}
                          type="button"
                          className={
                            incomeCadenceFilter === item.cadence
                              ? "sub-filter-pill sub-filter-pill--active"
                              : "sub-filter-pill"
                          }
                          aria-pressed={incomeCadenceFilter === item.cadence}
                          data-testid={`budget-income-cadence-${item.cadence}`}
                          onClick={() => setIncomeCadenceFilter(item.cadence)}
                        >
                          <span>{localizeCadence(item.cadence)}</span>
                          <span className="sub-filter-count mono-num">{item.count}</span>
                        </button>
                      ))}
                    </div>
                  </div>

                  {hasActiveIncomeFilters && (
                    <div className="budget-bills-filter-meta">
                      <span
                        className="budget-bills-count mono-num"
                        data-testid="budget-income-count"
                      >
                        {t("budget-bills-showing-count", {
                          shown: filteredIncomeLines.length,
                          total: incomeInScope.length,
                        })}
                      </span>
                      <button
                        type="button"
                        className="btn-sm"
                        data-testid="budget-income-clear-filters"
                        onClick={clearIncomeFilters}
                      >
                        {t("budget-bills-clear-filters")}
                      </button>
                    </div>
                  )}
                </div>
              )}
            </CollapsibleHeaderSection>
            {viewMode === "boxes" && employmentSection}
            {/* Non-paycheck income lines */}
            <CollapsibleFormCard
              title={editingIncId !== null ? t("bgt-inc-edit-title") : t("bgt-inc-add-title")}
              toggleLabel={incFormExpanded ? t("bgt-form-hide") : t("bgt-inc-add-toggle")}
              badgeText={editingIncId !== null ? t("collapsible-editing-badge") : undefined}
              expanded={incFormExpanded}
              onExpandedChange={handleIncFormExpandedChange}
              testId="budget-income-form-card"
              toggleTestId="toggle-add-income-form"
              lockEpoch={lockEpoch}
              autoFocusFirstInput={true}
              focusRequestKey={editingIncId !== null ? incEditFocusSeq : 0}
            >
            <LedgerWriteForm
              onSubmit={(e) => void handleSubmitInc(e)}
              data-testid="budget-income-line-form"
            >
              <div className="inv-detail-editor inv-detail-editor--flush">
                <div className="field-group">
                  <label htmlFor="bgt-inc-name">{t("bgt-inc-name")}</label>
                  <input
                    id="bgt-inc-name"
                    type="text"
                    required
                    value={incName}
                    onChange={(e) => setIncName(e.target.value)}
                  />
                </div>
                <div className="field-group">
                  <label htmlFor="bgt-inc-person">{t("bgt-inc-person")}</label>
                  <select
                    id="bgt-inc-person"
                    value={incPersonId}
                    onChange={(e) => setIncPersonId(e.target.value)}
                  >
                    <option value="">{t("lp-loan-linked-none")}</option>
                    {activePeople.map((p) => (
                      <option key={p.id} value={String(p.id)}>
                        {p.preferred_name}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="field-group">
                  <label htmlFor="bgt-inc-amount">{t("bgt-line-amount")}</label>
                  <input
                    id="bgt-inc-amount"
                    type="text"
                    required
                    value={incAmount}
                    onChange={(e) => setIncAmount(e.target.value)}
                  />
                </div>
                <div className="field-group">
                  <label htmlFor="bgt-inc-cadence">{t("bgt-line-cadence")}</label>
                  <select
                    id="bgt-inc-cadence"
                    value={incCadence}
                    onChange={(e) => setIncCadence(e.target.value)}
                  >
                    {BUDGET_CADENCES.map((c) => (
                      <option key={c.code} value={c.code}>
                        {t(c.labelKey)}
                      </option>
                    ))}
                  </select>
                </div>
                {incCadence === "times_per_year" && (
                  <div className="field-group">
                    <label htmlFor="bgt-inc-tpy">{t("bgt-line-times-per-year")}</label>
                    <input
                      id="bgt-inc-tpy"
                      type="number"
                      min={1}
                      max={366}
                      value={incTimesPerYear}
                      onChange={(e) => setIncTimesPerYear(e.target.value)}
                    />
                  </div>
                )}
                <label className="checkbox-row">
                  <input
                    type="checkbox"
                    checked={incIncluded}
                    onChange={(e) => setIncIncluded(e.target.checked)}
                  />
                  <span>{t("bgt-line-included")}</span>
                </label>
                <div className="btn-row">
                  {editingIncId !== null && (
                    <button type="button" className="btn-subtle" disabled={incBusy} onClick={resetIncForm}>
                      {t("dialog-cancel")}
                    </button>
                  )}
                  <button type="submit" className="btn-primary" disabled={incBusy} aria-busy={incBusy || undefined}>
                    {t("dialog-save")}
                  </button>
                </div>
              </div>
            </LedgerWriteForm>
            </CollapsibleFormCard>

            {viewMode === "spreadsheet" ? (
              <div data-testid="budget-income-spreadsheet-wrap">
                <BudgetIncomeSpreadsheet
                  lockEpoch={lockEpoch}
                  client={client}
                  incomes={filteredIncomeLines}
                  query={headerCollapsed ? incomeSearchQuery : undefined}
                  onQueryChange={headerCollapsed ? setIncomeSearchQuery : undefined}
                  totalCount={incomeInScope.length}
                  emptyMessage={incomeInScope.length === 0 ? noIncomeMessage
                    : hasActiveIncomeFilters ? t("budget-income-empty-filtered") : undefined}
                  onClearFilters={hasActiveIncomeFilters ? clearIncomeFilters : undefined}
                  reportingCurrency={reportingCurrency}
                  reportingScale={reportingScale}
                  maskAmounts={maskAmounts}
                  enterAdvancesRow={enterAdvancesRow}
                  onDataUpdated={onDataUpdated}
                  onLockedError={onLockedError}
                  onBanner={setBanner}
                  onEditIncome={startEditInc}
                  onDeleteIncome={handleDeleteInc}
                />
              </div>
            ) : (
              <>
            {incomeInScope.length === 0 ? (
              <EmptyState message={noIncomeMessage} />
            ) : filteredIncomeLines.length === 0 && hasActiveIncomeFilters ? (
              <EmptyState
                compact={true}
                variant="filtered"
                testId="budget-income-empty-filtered"
                message={t("budget-income-empty-filtered")}
                actionLabel={t("budget-bills-clear-filters")}
                onAction={clearIncomeFilters}
                actionTestId="budget-income-empty-clear"
              />
            ) : (
              filteredIncomeLines.map((inc) => (
                <article
                  key={inc.id}
                  className="inv-card"
                  data-testid={`budget-inc-row-${inc.id}`}
                  data-search-record={`income_line:${inc.id}`}
                  onContextMenu={(e) =>
                    openContextMenu(e, [
                      {
                        id: "edit",
                        requiresWrite: true,
                        label: t("ctx-edit"),
                        onSelect: () => startEditInc(inc),
                      },
                      {
                        id: "copy",
                        label: t("ctx-copy"),
                        onSelect: () => {
                          void copyPlainText(
                            maskAmounts
                              ? inc.name
                              : `${inc.name}: ${formatMoney(inc.effective_monthly_minor, reportingCurrency, reportingScale)}`,
                          );
                        },
                      },
                      { id: "div-del", kind: "divider" },
                      {
                        id: "delete",
                        requiresWrite: true,
                        label: t("ctx-delete"),
                        danger: true,
                        disabled: incBusy,
                        onSelect: () => handleDeleteInc(inc.id),
                      },
                    ])
                  }
                >
                  <div className="inv-card-header">
                    <div className="row-wrap">
                      <strong>{inc.name}</strong>
                      {inc.person_name && <span className="tag-badge">{inc.person_name}</span>}
                      <span className="tag-badge">{localizeCadence(inc.cadence)}</span>
                      {!inc.included && (
                        <span className="status-badge status-badge--unknown">
                          {t("bgt-line-badge-excluded")}
                        </span>
                      )}
                    </div>
                    <div className="btn-row">
                      <LedgerWriteButton type="button" className="btn-sm" onClick={() => startEditInc(inc)}>
                        {t("lp-prop-edit-btn")}
                      </LedgerWriteButton>
                      <LedgerWriteButton
                        type="button"
                        className="btn-sm btn-danger"
                        disabled={incBusy}
                        onClick={() => void handleDeleteInc(inc.id)}
                      >
                        {t("nw-action-delete")}
                      </LedgerWriteButton>
                    </div>
                  </div>
                  <div className="inv-amounts-row">
                    <div>
                      <div className="metric-label">{t("bgt-line-effective-monthly")}</div>
                      <MaskedMoneyValue
                        as="div"
                        valueMinor={inc.effective_monthly_minor}
                        currency={reportingCurrency}
                        scale={reportingScale}
                        maskAmounts={maskAmounts}
                        className="mono-num text-strong"
                      />
                    </div>
                  </div>
                </article>
              ))
            )}
              </>
            )}
            {viewMode === "spreadsheet" && employmentSection}
          </>
        )}

        {/* Collapsible Housing Facts, Contribution Facts & Quick Links */}
        <details className="nw-chart-card" data-testid="budget-facts-details">
          <summary style={{ cursor: "pointer", fontWeight: 600 }}>
            {t("bgt-facts-toggle")}
          </summary>
          <div style={{ display: "flex", flexDirection: "column", gap: "12px", marginTop: "12px" }}>
            {/* Housing facts (read-only) */}
            <div className="nw-chart-card" data-testid="budget-housing-facts">
              <strong>{t("bgt-housing-title")}</strong>
              {view.housing_facts.length === 0 ? (
                <span className="field-hint">{t("bgt-housing-empty")}</span>
              ) : (
                view.housing_facts.map((hf) => (
                  <div
                    key={hf.property_id}
                    className="nw-snapshot-row"
                    data-testid={`housing-fact-${hf.property_id}`}
                  >
                    <strong>{hf.nickname}</strong>
                    <div className="inv-amounts-row">
                      <div>
                        <div className="metric-label">{t("bgt-housing-hoa")}</div>
                        {hf.hoa_monthly_minor ? (
                          <MaskedValue
                            as="div"
                            value={t("bgt-per-month", {
                              amount: formatMoney(
                                hf.hoa_monthly_minor,
                                reportingCurrency,
                                reportingScale,
                              ),
                            })}
                            masked={maskAmounts}
                            className="mono-num"
                          />
                        ) : (
                          <div className="mono-num">{t("balance-unknown-dash")}</div>
                        )}
                      </div>
                      <div>
                        <div className="metric-label">{t("bgt-housing-tax")}</div>
                        {hf.property_tax_monthly_minor ? (
                          <MaskedValue
                            as="div"
                            value={t("bgt-per-month", {
                              amount: formatMoney(
                                hf.property_tax_monthly_minor,
                                reportingCurrency,
                                reportingScale,
                              ),
                            })}
                            masked={maskAmounts}
                            className="mono-num"
                          />
                        ) : (
                          <div className="mono-num">{t("balance-unknown-dash")}</div>
                        )}
                      </div>
                      <div>
                        <div className="metric-label">{t("bgt-housing-policy")}</div>
                        <div className="mono-num">
                          {hf.home_policy_carrier ? (
                            <>
                              {hf.home_policy_carrier}
                              {hf.home_policy_monthly_minor && (
                                <>
                                  {" "}
                                  <MaskedValue
                                    value={`(${t("bgt-per-month", {
                                      amount: formatMoney(
                                        hf.home_policy_monthly_minor,
                                        reportingCurrency,
                                        reportingScale,
                                      ),
                                    })})`}
                                    masked={maskAmounts}
                                    className="mono-num"
                                  />
                                </>
                              )}
                            </>
                          ) : t("balance-unknown-dash")}
                        </div>
                      </div>
                    </div>
                  </div>
                ))
              )}
            </div>

            {/* Tax-advantaged contributions */}
            <div className="nw-chart-card" data-testid="budget-contribution-facts">
              <strong>{t("bgt-contrib-title")}</strong>
              {view.contribution_facts.length === 0 ? (
                <span className="field-hint">{t("bgt-contrib-empty")}</span>
              ) : (
                view.contribution_facts.map((cf) => (
                  <div
                    key={cf.account_id}
                    className="nw-snapshot-row"
                    data-testid={`contrib-fact-${cf.account_id}`}
                  >
                    <div style={{ display: "flex", gap: "8px", alignItems: "center", flexWrap: "wrap" }}>
                      <strong>{cf.account_name}</strong>
                      {cf.subtype && <span className="tag-badge">{cf.subtype}</span>}
                      {cf.primary_owner_name && (
                        <span className="field-hint">{cf.primary_owner_name}</span>
                      )}
                      {cf.over_limit && !maskAmounts && (
                        <span className="status-badge status-badge--stale">
                          {t("bgt-contrib-over-limit")}
                        </span>
                      )}
                    </div>
                    <div className="inv-amounts-row">
                      <div>
                        <div className="metric-label">{t("bgt-contrib-planned")}</div>
                        <MaskedMoneyValue
                          as="div"
                          valueMinor={cf.planned_monthly_minor}
                          currency={reportingCurrency}
                          scale={reportingScale}
                          maskAmounts={maskAmounts}
                        />
                      </div>
                      {cf.ytd_employee_minor && (
                        <div>
                          <div className="metric-label">{t("bgt-contrib-ytd")}</div>
                          <MaskedMoneyValue
                            as="div"
                            valueMinor={cf.ytd_employee_minor}
                            currency={reportingCurrency}
                            scale={reportingScale}
                            maskAmounts={maskAmounts}
                          />
                        </div>
                      )}
                      {cf.annual_limit_minor && (
                        <div>
                          <div className="metric-label">{t("bgt-contrib-limit")}</div>
                          <MaskedMoneyValue
                            as="div"
                            valueMinor={cf.annual_limit_minor}
                            currency={reportingCurrency}
                            scale={reportingScale}
                            maskAmounts={maskAmounts}
                          />
                        </div>
                      )}
                      {cf.shared_remaining_room_minor && (
                        <div>
                          <div className="metric-label">{t("bgt-contrib-room")}</div>
                          <MaskedMoneyValue
                            as="div"
                            valueMinor={cf.shared_remaining_room_minor}
                            currency={reportingCurrency}
                            scale={reportingScale}
                            maskAmounts={maskAmounts}
                          />
                        </div>
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>

            {/* Links panel */}
            <div className="nw-chart-card" data-testid="budget-links-panel">
              <strong>{t("bgt-links-title")}</strong>
              {view.links.length === 0 ? (
                <span className="field-hint">{t("bgt-links-empty")}</span>
              ) : (
                view.links.map((lk, idx) => (
                  <div key={`${lk.source_kind}-${lk.source_id}-${idx}`} className="quote-row">
                    <div>
                      <strong>{lk.label}</strong>{" "}
                      <span className="field-hint mono-num">{lk.url}</span>
                    </div>
                    <button
                      type="button"
                      className="btn-sm"
                      onClick={() => void handleOpenExternalUrl(lk.url)}
                    >
                      {t("bgt-link-open")}
                    </button>
                  </div>
                ))
              )}
            </div>
          </div>
        </details>
      </div>
    </section>
  );
});
