import { LedgerWriteButton, LedgerWriteForm } from "./LedgerWriteControls";
import { scopePersonRows } from "@/hooks/ignoredPageData";
import { excludeIgnoredTaxPayments } from "./taxFilters";
import { useSearchTarget } from "@/hooks/useSearchTarget";
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { useI18n } from "@/i18n/I18nProvider";
import {
  localYearMonth,
  minorUnitsToEditableString,
  parseStrictBigInt,
} from "@/i18n/format";
import { IpcClientError, normalizeIpcError, type CaiShenClient } from "@/ipc/client";
import { beginEditorSecretLoad } from "./revealEditorSecrets";
import type {
  AccountRowDto,
  MinorUnitsString,
  PersonDto,
  PinnedLinkDto,
  TaxInstallmentDto,
  TaxPaymentDto,
  TaxYearDto,
  ViewMode,
} from "@/ipc/types";
import { CollapsibleFormCard } from "./CollapsibleFormCard";
import { DateInputWithToday } from "./DateInputWithToday";
import { EmptyState } from "./EmptyState";
import { PasswordInput } from "./PasswordInput";
import { useGlobalPersonFilter, useReportGlobalPersonCounts } from "@/hooks/useGlobalPersonFilter";
import { PersonFilterBar } from "./PersonFilterBar";
import { CollapsibleHeaderSection, HeaderSummaryAmount, ScreenHeader, withScreenChrome } from "./ScreenHeader";
import { SecretFieldControl } from "./SecretFieldControl";
import { StatusBanner, type BannerMessage } from "./StatusBanner";
import { TabBar } from "./TabBar";
import {
  TaxPaymentsKpiStrip,
  inferTaxPaymentQuarter,
  type TaxQuarter,
} from "./TaxPaymentsKpiStrip";
import { TaxJurisdictionStrip, taxJurisdictionLabelKey } from "./TaxJurisdictionStrip";
import { TaxRefCopyPill } from "./TaxRefCopyPill";
import { MaskedMoneyValue, MaskedValue } from "./MaskedValue";
import { YearStepperInput } from "./YearStepperInput";
import { TaxPaymentsSpreadsheet, ViewModeToggle } from "./spreadsheet";
import { copyPlainText, useContextMenu, type ContextMenuEntry } from "./ContextMenu";
import { useConfirmDialog } from "./ConfirmDialog";
import { useToast } from "./ToastProvider";
import {
  parseOptionalInt,
  parseOptionalMoneyMinor,
  parseRequiredMoneyMinor,
} from "./formHelpers";
import {
  MAX_TAX_YEAR,
  MIN_TAX_YEAR,
  TAX_JURISDICTION_BUCKETS,
  clampTaxYear,
  classifyTaxJurisdiction,
  computeTaxJurisdictionBreakdown,
  computeTaxPaymentPersonCounts,
  filterTaxPaymentsByJurisdiction,
  filterTaxPaymentsByPerson,
  type TaxJurisdictionBreakdown,
  type TaxJurisdictionBucket,
  type TaxJurisdictionBucketSummary,
  type TaxJurisdictionFilter,
  type TaxJurisdictionResolveContext,
  type TaxPaymentFilterable,
  type TaxPaymentJurisdictionInput,
  type TaxPaymentPersonResolveContext,
} from "./taxFilters";
import { useScreenActions } from "./useScreenActions";
import { useSecretActions } from "./useSecretActions";

export {
  MAX_TAX_YEAR,
  MIN_TAX_YEAR,
  TAX_JURISDICTION_BUCKETS,
  clampTaxYear,
  classifyTaxJurisdiction,
  computeTaxJurisdictionBreakdown,
  computeTaxPaymentPersonCounts,
  filterTaxPaymentsByJurisdiction,
  filterTaxPaymentsByPerson,
  type TaxJurisdictionBreakdown,
  type TaxJurisdictionBucket,
  type TaxJurisdictionBucketSummary,
  type TaxJurisdictionFilter,
  type TaxJurisdictionResolveContext,
  type TaxPaymentFilterable,
  type TaxPaymentJurisdictionInput,
  type TaxPaymentPersonResolveContext,
};

const PAYMENT_METHOD_KINDS = new Set([
  "checking",
  "savings",
  "cash",
  "gift_card",
  "credit_card",
  "debit_card",
]);

function paymentTotalChargedMinor(p: TaxPaymentDto): string {
  if (p.total_charged_minor != null && p.total_charged_minor.trim() !== "") {
    return p.total_charged_minor;
  }
  const taxPaid = parseStrictBigInt(p.amount_minor) ?? 0n;
  const fee = parseStrictBigInt(p.processor_fee_minor) ?? 0n;
  return (taxPaid + fee).toString();
}

export interface TaxScreenProps {
  ignoredPeople?: ReadonlySet<number>;
  client: CaiShenClient;
  taxYears: TaxYearDto[];
  pinnedLinks: PinnedLinkDto[];
  people: PersonDto[];
  accounts: AccountRowDto[];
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

const NO_IGNORED_PEOPLE: ReadonlySet<number> = new Set();

export const TaxScreen = withScreenChrome(function TaxScreen({
  client,
  taxYears: allTaxYears,
  pinnedLinks: allPinnedLinks,
  ignoredPeople = NO_IGNORED_PEOPLE,
  people,
  accounts,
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
}: TaxScreenProps) {
  const taxYears = useMemo(() => scopePersonRows(allTaxYears, ignoredPeople, (row) => row.person_id),
    [allTaxYears, ignoredPeople]);
  const pinnedLinks = useMemo(() => scopePersonRows(allPinnedLinks, ignoredPeople, (row) => row.person_id),
    [allPinnedLinks, ignoredPeople]);
  const { locale, t, formatMoney, formatDate, formatError } = useI18n();
  const { confirm } = useConfirmDialog();
  const { pushToast } = useToast();
  const { openContextMenu } = useContextMenu();

  const activePeople = useMemo(() => people.filter((p) => !p.archived), [people]);
  const paymentMethodAccounts = useMemo(
    () => accounts.filter((a) => !a.closed_on && PAYMENT_METHOD_KINDS.has(a.kind)),
    [accounts],
  );
  const parsedTodayYear = useMemo(() => {
    const match = /^(\d{4})/.exec(today.trim());
    if (!match) return null;
    const yr = Number(match[1]);
    return Number.isInteger(yr) && yr >= MIN_TAX_YEAR && yr <= MAX_TAX_YEAR ? yr : null;
  }, [today]);
  const defaultYear = parsedTodayYear ?? clampTaxYear(localYearMonth().year);

  const [filterState, setFilterState] = useState<{
    epoch: number;
    personId: number | null;
    jurisdiction: TaxJurisdictionBucket | null;
    quarter: TaxQuarter | null;
    yearNum: number | null;
    yearId: number | null;
  }>(() => ({
    epoch: lockEpoch,
    personId: null,
    jurisdiction: null,
    quarter: null,
    yearNum: null,
    yearId: null,
  }));

  const globalPersonFilter = useGlobalPersonFilter();
  const setGlobalPersonId = globalPersonFilter?.setSelectedPersonId;
  const selectedPersonId = globalPersonFilter
    ? globalPersonFilter.selectedPersonId
    : filterState.epoch === lockEpoch ? filterState.personId : null;
  const selectedJurisdiction = filterState.epoch === lockEpoch ? filterState.jurisdiction : null;
  const selectedQuarter = filterState.epoch === lockEpoch ? filterState.quarter : null;
  const userYearNum = filterState.epoch === lockEpoch ? filterState.yearNum : null;
  const userYearId = filterState.epoch === lockEpoch ? filterState.yearId : null;

  const searchTarget = useSearchTarget();
  const searchYear = useMemo(() => {
    if (!searchTarget) return undefined;
    switch (searchTarget.table) {
      case "tax_year":
        return taxYears.find((year) => year.id === searchTarget.record_id);
      case "tax_payment":
        return taxYears.find((year) => year.payments.some((payment) => payment.id === searchTarget.record_id));
      case "pinned_link": {
        const link = pinnedLinks.find((item) => item.id === searchTarget.record_id);
        return taxYears.find((year) => year.id === link?.tax_year_id);
      }
      default:
        return undefined;
    }
  }, [pinnedLinks, searchTarget, taxYears]);
  const defaultTaxYear = useMemo(
    () => taxYears.find((y) => y.year === defaultYear) ?? taxYears[0] ?? null,
    [defaultYear, taxYears],
  );

  const activeYear = userYearNum ?? searchYear?.year ?? defaultTaxYear?.year ?? defaultYear;
  const isCurrentTaxYear = parsedTodayYear !== null && activeYear === parsedTodayYear;

  const selectedYear = useMemo(() => {
    if (userYearId !== null) {
      const exact = taxYears.find((y) => y.id === userYearId);
      if (exact) {
        return exact;
      }
    }
    if (userYearNum !== null) {
      if (selectedPersonId !== null) {
        const personMatch = taxYears.find(
          (y) => y.year === userYearNum && y.person_id === selectedPersonId,
        );
        if (personMatch) return personMatch;
      }
      const householdMatch = taxYears.find(
        (y) => y.year === userYearNum && y.person_id == null,
      );
      if (householdMatch) return householdMatch;
      return taxYears.find((y) => y.year === userYearNum) ?? null;
    }
    return searchYear ?? defaultTaxYear;
  }, [defaultTaxYear, searchYear, selectedPersonId, taxYears, userYearId, userYearNum]);

  const handleSelectPerson = useCallback(
    (nextPersonId: number | null) => {
      if (setGlobalPersonId) {
        setGlobalPersonId(nextPersonId);
        return;
      }
      setFilterState((prev) => ({
        epoch: lockEpoch,
        personId: nextPersonId,
        jurisdiction: prev.epoch === lockEpoch ? prev.jurisdiction : null,
        quarter: prev.epoch === lockEpoch ? prev.quarter : null,
        yearNum: prev.epoch === lockEpoch ? prev.yearNum : null,
        yearId: prev.epoch === lockEpoch ? prev.yearId : null,
      }));
    },
    [lockEpoch, setGlobalPersonId],
  );

  const handleSelectJurisdiction = useCallback(
    (nextJurisdiction: TaxJurisdictionBucket | null) => {
      setFilterState((prev) => ({
        epoch: lockEpoch,
        personId: prev.epoch === lockEpoch ? prev.personId : null,
        jurisdiction: nextJurisdiction,
        quarter: prev.epoch === lockEpoch ? prev.quarter : null,
        yearNum: prev.epoch === lockEpoch ? prev.yearNum : null,
        yearId: prev.epoch === lockEpoch ? prev.yearId : null,
      }));
    },
    [lockEpoch],
  );

  const handleSelectQuarter = useCallback(
    (nextQuarter: TaxQuarter | null) => {
      setFilterState((prev) => ({
        epoch: lockEpoch,
        personId: prev.epoch === lockEpoch ? prev.personId : null,
        jurisdiction: prev.epoch === lockEpoch ? prev.jurisdiction : null,
        quarter: nextQuarter,
        yearNum: prev.epoch === lockEpoch ? prev.yearNum : null,
        yearId: prev.epoch === lockEpoch ? prev.yearId : null,
      }));
    },
    [lockEpoch],
  );

  const handleClearFilters = useCallback(() => {
    setGlobalPersonId?.(null);
    setFilterState((prev) => ({
      epoch: lockEpoch,
      personId: null,
      jurisdiction: null,
      quarter: null,
      yearNum: prev.epoch === lockEpoch ? prev.yearNum : null,
      yearId: prev.epoch === lockEpoch ? prev.yearId : null,
    }));
  }, [lockEpoch, setGlobalPersonId]);

  const handleSelectTaxYearRecord = useCallback(
    (yearId: number) => {
      const matched = taxYears.find((y) => y.id === yearId) ?? null;
      setFilterState((prev) => ({
        epoch: lockEpoch,
        personId: prev.epoch === lockEpoch ? prev.personId : null,
        jurisdiction: null,
        quarter: null,
        yearNum: matched ? matched.year : (prev.epoch === lockEpoch ? prev.yearNum : null),
        yearId: matched ? matched.id : null,
      }));
      setPayFormExpanded((matched?.payments.length ?? 0) === 0);
    },
    [lockEpoch, taxYears],
  );

  const handleStepYear = useCallback(
    (targetYear: number) => {
      const clamped = clampTaxYear(targetYear);
      const preferred =
        (selectedPersonId !== null
          ? taxYears.find((y) => y.year === clamped && y.person_id === selectedPersonId)
          : undefined) ??
        taxYears.find((y) => y.year === clamped && y.person_id == null) ??
        taxYears.find((y) => y.year === clamped) ??
        null;
      setFilterState((prev) => ({
        epoch: lockEpoch,
        personId: prev.epoch === lockEpoch ? prev.personId : null,
        jurisdiction: null,
        quarter: null,
        yearNum: clamped,
        yearId: preferred?.id ?? null,
      }));
      setNewYearNum(String(clamped));
      setPayFormExpanded((preferred?.payments.length ?? 0) === 0);
    },
    [lockEpoch, selectedPersonId, taxYears],
  );

  const [tab, setTab] = useState<"installments" | "payments" | "links">(
    searchTarget?.table === "tax_payment" ? "payments" : searchTarget?.table === "pinned_link" ? "links" : "installments",
  );
  const [banner, setBanner] = useState<BannerMessage | null>(null);
  const secretActions = useSecretActions({
    client,
    lockEpoch,
    onLockedError,
    onNotice: setBanner,
  });

  // Create tax year form
  const [newYearNum, setNewYearNum] = useState(String(defaultYear));
  const [newYearPersonId, setNewYearPersonId] = useState("");
  const [newYearLabel, setNewYearLabel] = useState("");
  const [newYearSeedUs, setNewYearSeedUs] = useState(true);
  const [newYearNotes, setNewYearNotes] = useState("");
  const [yearBusy, setYearBusy] = useState(false);

  // Installment form
  const [editingInstId, setEditingInstId] = useState<number | null>(null);
  const [editingInstVersion, setEditingInstVersion] = useState(1);
  const [addInstPeriod, setAddInstPeriod] = useState("");
  const [addInstDueDate, setAddInstDueDate] = useState("");
  const [addInstAmountDue, setAddInstAmountDue] = useState("");
  const [addInstNotes, setAddInstNotes] = useState("");
  const [instPeriod, setInstPeriod] = useState("");
  const [instDueDate, setInstDueDate] = useState("");
  const [instAmountDue, setInstAmountDue] = useState("");
  const [instNotes, setInstNotes] = useState("");
  const [instBusy, setInstBusy] = useState(false);

  // Payment form
  const [payFormExpanded, setPayFormExpanded] = useState<boolean>(
    () => (defaultTaxYear?.payments.length ?? 0) === 0,
  );
  const [editingPayId, setEditingPayId] = useState<number | null>(null);
  const [payEditFocusSeq, setPayEditFocusSeq] = useState(0);
  const [editingPayVersion, setEditingPayVersion] = useState(1);
  const [payInstId, setPayInstId] = useState("");
  const [payDate, setPayDate] = useState(today || `${defaultYear}-04-15`);
  const [payAmount, setPayAmount] = useState("");
  const [payFee, setPayFee] = useState("");
  const [payMethodId, setPayMethodId] = useState("");
  const [payProcessor, setPayProcessor] = useState("");
  const [paySiteUrl, setPaySiteUrl] = useState("");
  const [payConf, setPayConf] = useState("");
  const [payClearConf, setPayClearConf] = useState(false);
  const [payEft, setPayEft] = useState("");
  const [payClearEft, setPayClearEft] = useState(false);
  const paySecretLoadGen = useRef(0);
  const payClearConfRef = useRef(false);
  const payClearEftRef = useRef(false);
  payClearConfRef.current = payClearConf;
  payClearEftRef.current = payClearEft;
  const [payNotes, setPayNotes] = useState("");
  const [payBusy, setPayBusy] = useState(false);

  // Pinned link form
  const [editingLinkId, setEditingLinkId] = useState<number | null>(null);
  const [editingLinkVersion, setEditingLinkVersion] = useState(1);
  const [linkLabel, setLinkLabel] = useState("");
  const [linkUrl, setLinkUrl] = useState("");
  const [linkPersonId, setLinkPersonId] = useState("");
  const [linkAttachYear, setLinkAttachYear] = useState(true);
  const [linkNotes, setLinkNotes] = useState("");
  const [linkBusy, setLinkBusy] = useState(false);

  const prevLockEpochRef = useRef(lockEpoch);
  const lockEpochRef = useRef(lockEpoch);
  lockEpochRef.current = lockEpoch;
  const deleteBusyRef = useRef(false);
  useEffect(() => {
    deleteBusyRef.current = false;
  }, [lockEpoch]);
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (prevLockEpochRef.current !== lockEpoch) {
      prevLockEpochRef.current = lockEpoch;
      setFilterState({
        epoch: lockEpoch,
        personId: null,
        jurisdiction: null,
        quarter: null,
        yearNum: null,
        yearId: null,
      });
      setNewYearNum(String(defaultYear));
      setBanner(null);
      setAddInstPeriod("");
      setAddInstDueDate("");
      setAddInstAmountDue("");
      setAddInstNotes("");
      setEditingInstId(null);
      setEditingInstVersion(1);
      setInstPeriod("");
      setInstDueDate("");
      setInstAmountDue("");
      setInstNotes("");
      setPayFormExpanded(false);
      setEditingPayId(null);
      setPayEditFocusSeq(0);
      setEditingPayVersion(1);
      setPayInstId("");
      setPayDate(today || `${defaultYear}-04-15`);
      setPayAmount("");
      setPayFee("");
      setPayMethodId("");
      setPayProcessor("");
      setPaySiteUrl("");
      setPayConf("");
      setPayClearConf(false);
      setPayEft("");
      setPayClearEft(false);
      setPayNotes("");
    }
  }, [defaultYear, lockEpoch, today]);

  const personResolveContext = useMemo<TaxPaymentPersonResolveContext>(
    () => ({
      accounts,
      taxYearPersonId: selectedYear?.person_id ?? null,
    }),
    [accounts, selectedYear?.person_id],
  );

  const paymentsInScope = useMemo(() => selectedYear
    ? excludeIgnoredTaxPayments(selectedYear.payments, ignoredPeople, personResolveContext)
    : [], [selectedYear, ignoredPeople, personResolveContext]);
  const personCounts = useMemo(
    () =>
      selectedYear
        ? computeTaxPaymentPersonCounts(paymentsInScope, personResolveContext)
        : new Map<number, number>(),
    [paymentsInScope, personResolveContext, selectedYear],
  );

  const filterPeople = useMemo(
    () => people.filter((p) => !p.archived || personCounts.has(p.id)),
    [people, personCounts],
  );

  const selectedPersonName = useMemo(() => {
    if (selectedPersonId === null) return "";
    return (
      people.find((p) => p.id === selectedPersonId)?.preferred_name ??
      t("tax-person-filter-all")
    );
  }, [people, selectedPersonId, t]);

  const personFilteredPayments = useMemo(() => {
    if (!selectedYear) return [];
    return filterTaxPaymentsByPerson(
      paymentsInScope,
      selectedPersonId,
      personResolveContext,
    );
  }, [paymentsInScope, personResolveContext, selectedPersonId, selectedYear]);

  const jurisdictionResolveContext = useMemo<TaxJurisdictionResolveContext>(
    () => ({
      taxYearLabel: selectedYear?.label ?? null,
    }),
    [selectedYear?.label],
  );

  const jurisdictionFilteredPayments = useMemo(
    () =>
      filterTaxPaymentsByJurisdiction(
        personFilteredPayments,
        selectedJurisdiction,
        jurisdictionResolveContext,
      ),
    [jurisdictionResolveContext, personFilteredPayments, selectedJurisdiction],
  );

  const selectedJurisdictionLabel = useMemo(
    () => (selectedJurisdiction ? t(taxJurisdictionLabelKey(selectedJurisdiction)) : ""),
    [selectedJurisdiction, t],
  );

  const filteredPayments = useMemo(() => {
    if (selectedQuarter === null) return jurisdictionFilteredPayments;
    return jurisdictionFilteredPayments.filter(
      (p) => inferTaxPaymentQuarter(p) === selectedQuarter,
    );
  }, [jurisdictionFilteredPayments, selectedQuarter]);

  const paymentsAreFiltered = ignoredPeople.size > 0 || selectedPersonId !== null || selectedJurisdiction !== null || selectedQuarter !== null;
  const summaryMetrics = useMemo(() => {
    if (!selectedYear) return null;
    const yearTotals = {
      totalDueMinor: selectedYear.total_due_minor ?? null,
      hasUnknownInstallments: selectedYear.has_unknown_installments,
      knownDueMinor: selectedYear.known_due_minor,
      totalNetPaidMinor: selectedYear.total_net_paid_minor,
      totalFeesMinor: selectedYear.total_fees_minor,
      totalGrossPaidMinor: selectedYear.total_gross_paid_minor,
      remainingDueMinor: selectedYear.remaining_due_minor ?? null,
      yearCreditMinor: selectedYear.year_credit_minor,
    };
    if (!paymentsAreFiltered) return yearTotals;

    let netPaid = 0n;
    let fees = 0n;
    for (const payment of filteredPayments) {
      netPaid += parseStrictBigInt(payment.amount_minor) ?? 0n;
      const fee = parseStrictBigInt(payment.processor_fee_minor) ?? 0n;
      if (fee > 0n) fees += fee;
    }
    return {
      ...yearTotals,
      totalNetPaidMinor: netPaid.toString(),
      totalFeesMinor: fees.toString(),
      totalGrossPaidMinor: (netPaid + fees).toString(),
    };
  }, [filteredPayments, paymentsAreFiltered, selectedYear]);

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

  const handleCreateTaxYear = async (e: FormEvent) => {
    e.preventDefault();
    const yr = parseOptionalInt(newYearNum, 1970, 2200);
    if (yr === null || yr === "INVALID") {
      setBanner({ kind: "error", text: formatError("invalid_constraint") });
      return;
    }
    setYearBusy(true);
    setBanner(null);
    try {
      const startEpoch = lockEpochRef.current;
      const created = await client.createTaxYear({
        year: yr,
        person_id: newYearPersonId ? Number(newYearPersonId) : null,
        label: newYearLabel.trim() || null,
        seed_us_quarterly: newYearSeedUs,
        notes: newYearNotes.trim() || null,
      });
      if (!mountedRef.current || lockEpochRef.current !== startEpoch) return;
      setFilterState((prev) => ({
        epoch: lockEpoch,
        personId: prev.epoch === lockEpoch ? prev.personId : null,
        jurisdiction: null,
        quarter: null,
        yearNum: created.year,
        yearId: created.id,
      }));
      setNewYearLabel("");
      setNewYearNotes("");
      await onDataUpdated();
      if (!mountedRef.current || lockEpochRef.current !== startEpoch) return;
      pushToast({ kind: "success", text: t("tax-year-created", { year: created.year }) });
    } catch (err) {
      if (mountedRef.current) handleError(err);
    } finally {
      if (mountedRef.current) setYearBusy(false);
    }
  };

  const handleDeleteTaxYear = async (id: number) => {
    if (deleteBusyRef.current) return;
    const startEpoch = lockEpochRef.current;
    deleteBusyRef.current = true;
    let startedMutation = false;
    try {
      const target = taxYears.find((y) => y.id === id);
      if (
        !(await confirm({
          message: target
            ? t("confirm-delete-named-prompt", { name: `${target.year} ${target.label}`.trim() })
            : t("confirm-delete-prompt"),
          confirmBeforeDelete,
        }))
      ) {
        return;
      }
      if (!mountedRef.current || lockEpochRef.current !== startEpoch) return;
      startedMutation = true;
      setYearBusy(true);
      setBanner(null);
      await client.deleteTaxYear(id);
      if (!mountedRef.current || lockEpochRef.current !== startEpoch) return;
      await onDataUpdated();
      if (!mountedRef.current || lockEpochRef.current !== startEpoch) return;
      pushToast({ kind: "success", text: t("tax-year-deleted") });
    } catch (err) {
      if (mountedRef.current && lockEpochRef.current === startEpoch) handleError(err);
    } finally {
      if (lockEpochRef.current === startEpoch) {
        deleteBusyRef.current = false;
        if (startedMutation && mountedRef.current) setYearBusy(false);
      }
    }
  };

  const resetInstForm = () => {
    setEditingInstId(null);
    setEditingInstVersion(1);
    setInstPeriod("");
    setInstDueDate("");
    setInstAmountDue("");
    setInstNotes("");
  };

  const startEditInst = (inst: TaxInstallmentDto) => {
    setEditingInstId(inst.id);
    setEditingInstVersion(inst.version);
    setInstPeriod(inst.period_label);
    setInstDueDate(inst.due_date);
    setInstAmountDue(minorUnitsToEditableString(inst.amount_due_minor, reportingScale));
    setInstNotes(inst.notes ?? "");
  };

  const handleAddInst = async (e: FormEvent) => {
    e.preventDefault();
    if (!selectedYear || instBusy || !addInstPeriod.trim() || !addInstDueDate.trim()) return;
    const startEpoch = lockEpochRef.current;
    setInstBusy(true);
    setBanner(null);
    try {
      const created = await client.addTaxInstallment({
        tax_year_id: selectedYear.id,
        period_label: addInstPeriod.trim(),
        due_date: addInstDueDate.trim(),
        amount_due_minor: parseOptMoney(addInstAmountDue),
        notes: addInstNotes.trim() || null,
      });
      if (!mountedRef.current || lockEpochRef.current !== startEpoch) return;
      setAddInstPeriod("");
      setAddInstDueDate("");
      setAddInstAmountDue("");
      setAddInstNotes("");
      await onDataUpdated();
      if (!mountedRef.current || lockEpochRef.current !== startEpoch) return;
      pushToast({ kind: "success", text: t("tax-inst-created", { label: created.period_label }) });
    } catch (err) {
      if (mountedRef.current && lockEpochRef.current === startEpoch) handleError(err);
    } finally {
      if (mountedRef.current && lockEpochRef.current === startEpoch) setInstBusy(false);
    }
  };

  const handleEditInst = async (e: FormEvent) => {
    e.preventDefault();
    if (editingInstId === null || instBusy || !instPeriod.trim() || !instDueDate.trim()) return;
    const startEpoch = lockEpochRef.current;
    setInstBusy(true);
    setBanner(null);
    try {
      const updated = await client.updateTaxInstallment({
        id: editingInstId,
        expected_version: editingInstVersion,
        period_label: instPeriod.trim(),
        due_date: instDueDate.trim(),
        amount_due_minor: parseOptMoney(instAmountDue),
        notes: instNotes.trim() || null,
      });
      if (!mountedRef.current || lockEpochRef.current !== startEpoch) return;
      resetInstForm();
      await onDataUpdated();
      if (!mountedRef.current || lockEpochRef.current !== startEpoch) return;
      pushToast({ kind: "success", text: t("tax-inst-updated", { label: updated.period_label }) });
    } catch (err) {
      if (mountedRef.current && lockEpochRef.current === startEpoch) handleError(err);
    } finally {
      if (mountedRef.current && lockEpochRef.current === startEpoch) setInstBusy(false);
    }
  };

  const handleDeleteInst = async (id: number) => {
    if (deleteBusyRef.current) return;
    const startEpoch = lockEpochRef.current;
    deleteBusyRef.current = true;
    let startedMutation = false;
    try {
      const target = selectedYear?.installments.find((i) => i.id === id);
      if (
        !(await confirm({
          message: target
            ? t("confirm-delete-named-prompt", { name: target.period_label })
            : t("confirm-delete-prompt"),
          confirmBeforeDelete,
        }))
      ) {
        return;
      }
      if (!mountedRef.current || lockEpochRef.current !== startEpoch) return;
      startedMutation = true;
      setInstBusy(true);
      setBanner(null);
      await client.deleteTaxInstallment(id);
      if (!mountedRef.current || lockEpochRef.current !== startEpoch) return;
      if (editingInstId === id) resetInstForm();
      await onDataUpdated();
      if (!mountedRef.current || lockEpochRef.current !== startEpoch) return;
      pushToast({ kind: "success", text: t("tax-inst-deleted") });
    } catch (err) {
      if (mountedRef.current && lockEpochRef.current === startEpoch) handleError(err);
    } finally {
      if (lockEpochRef.current === startEpoch) {
        deleteBusyRef.current = false;
        if (startedMutation && mountedRef.current) setInstBusy(false);
      }
    }
  };

  const loadStoredPaymentSecrets = (payment: TaxPaymentDto) => {
    beginEditorSecretLoad(
      client,
      [
        ...(payment.has_confirmation_number
          ? [{ entity: "tax_payment" as const, id: payment.id, field: "confirmation_number" }]
          : []),
        ...(payment.has_eft_number
          ? [{ entity: "tax_payment" as const, id: payment.id, field: "eft_number" }]
          : []),
      ],
      {
        generation: paySecretLoadGen,
        epoch: lockEpochRef,
        onLocked: onLockedError,
        apply: (values) => {
          const confirmation = values.confirmation_number;
          const eft = values.eft_number;
          if (confirmation) {
            setPayConf((prev) => (prev === "" && !payClearConfRef.current ? confirmation : prev));
          }
          if (eft) {
            setPayEft((prev) => (prev === "" && !payClearEftRef.current ? eft : prev));
          }
        },
      },
    );
  };

  const resetPayForm = () => {
    paySecretLoadGen.current += 1;
    setEditingPayId(null);
    setEditingPayVersion(1);
    setPayInstId("");
    setPayDate(today || `${defaultYear}-04-15`);
    setPayAmount("");
    setPayFee("");
    setPayMethodId("");
    setPayProcessor("");
    setPaySiteUrl("");
    setPayConf("");
    setPayClearConf(false);
    setPayEft("");
    setPayClearEft(false);
    setPayNotes("");
  };

  const startEditPay = (p: TaxPaymentDto) => {
    setPayFormExpanded(true);
    setEditingPayId(p.id);
    setPayEditFocusSeq((seq) => seq + 1);
    setEditingPayVersion(p.version);
    setPayInstId(p.installment_id != null ? String(p.installment_id) : "");
    setPayDate(p.paid_on);
    setPayAmount(minorUnitsToEditableString(p.amount_minor, reportingScale));
    setPayFee(
      p.processor_fee_minor !== "0"
        ? minorUnitsToEditableString(p.processor_fee_minor, reportingScale)
        : "",
    );
    setPayMethodId(p.method_account_id != null ? String(p.method_account_id) : "");
    setPayProcessor(p.processor_name ?? "");
    setPaySiteUrl(p.site_url ?? "");
    setPayConf("");
    setPayClearConf(false);
    payClearConfRef.current = false;
    setPayEft("");
    setPayClearEft(false);
    payClearEftRef.current = false;
    setPayNotes(p.notes ?? "");
    loadStoredPaymentSecrets(p);
  };

  const handleSubmitPay = async (e: FormEvent) => {
    e.preventDefault();
    if (!selectedYear || !payDate.trim()) return;
    const startEpoch = lockEpochRef.current;
    setPayBusy(true);
    setBanner(null);
    try {
      const amountMinor = parseReqMoney(payAmount);
      const feeMinor = parseOptMoney(payFee) ?? "0";
      if (editingPayId !== null) {
        await client.updateTaxPayment({
          id: editingPayId,
          expected_version: editingPayVersion,
          installment_id: payInstId ? Number(payInstId) : null,
          paid_on: payDate.trim(),
          amount_minor: amountMinor,
          processor_fee_minor: feeMinor,
          method_account_id: payMethodId ? Number(payMethodId) : null,
          processor_name: payProcessor.trim() || null,
          site_url: paySiteUrl.trim() || null,
          confirmation_number: payConf.trim() || null,
          clear_confirmation_number: payClearConf,
          eft_number: payEft.trim() || null,
          clear_eft_number: payClearEft,
          notes: payNotes.trim() || null,
        });
        if (!mountedRef.current || lockEpochRef.current !== startEpoch) return;
        secretActions.hide(
          { entity: "tax_payment", id: editingPayId, field: "confirmation_number" },
          { entity: "tax_payment", id: editingPayId, field: "eft_number" },
        );
        resetPayForm();
        await onDataUpdated();
        if (!mountedRef.current || lockEpochRef.current !== startEpoch) return;
        pushToast({ kind: "success", text: t("tax-pay-updated") });
      } else {
        await client.addTaxPayment({
          tax_year_id: selectedYear.id,
          installment_id: payInstId ? Number(payInstId) : null,
          paid_on: payDate.trim(),
          amount_minor: amountMinor,
          processor_fee_minor: feeMinor,
          method_account_id: payMethodId ? Number(payMethodId) : null,
          processor_name: payProcessor.trim() || null,
          site_url: paySiteUrl.trim() || null,
          confirmation_number: payConf.trim() || null,
          eft_number: payEft.trim() || null,
          notes: payNotes.trim() || null,
        });
        if (!mountedRef.current || lockEpochRef.current !== startEpoch) return;
        resetPayForm();
        await onDataUpdated();
        if (!mountedRef.current || lockEpochRef.current !== startEpoch) return;
        pushToast({ kind: "success", text: t("tax-pay-created") });
      }
    } catch (err) {
      if (mountedRef.current && lockEpochRef.current === startEpoch) handleError(err);
    } finally {
      if (mountedRef.current && lockEpochRef.current === startEpoch) setPayBusy(false);
    }
  };

  const handleUpdatePaymentInline = async (
    row: TaxPaymentDto,
    patch: {
      paid_on?: string;
      amount_minor?: MinorUnitsString;
      processor_fee_minor?: MinorUnitsString | null;
      installment_id?: number | null;
      method_account_id?: number | null;
      notes?: string | null;
    },
  ) => {
    const amount = patch.amount_minor ?? row.amount_minor;
    const fee = patch.processor_fee_minor === undefined ? row.processor_fee_minor : patch.processor_fee_minor ?? "0";
    if ((parseStrictBigInt(amount) ?? 0n) <= 0n || (parseStrictBigInt(fee) ?? -1n) < 0n) {
      throw new IpcClientError("invalid_constraint");
    }
    try {
      await client.updateTaxPayment({
        id: row.id,
        expected_version: row.version,
        paid_on: patch.paid_on ?? row.paid_on,
        amount_minor: amount,
        processor_fee_minor: fee,
        installment_id: patch.installment_id !== undefined ? patch.installment_id : (row.installment_id ?? null),
        method_account_id: patch.method_account_id !== undefined ? patch.method_account_id : (row.method_account_id ?? null),
        processor_name: row.processor_name ?? null,
        site_url: row.site_url ?? null,
        confirmation_number: null,
        clear_confirmation_number: false,
        eft_number: null,
        clear_eft_number: false,
        notes: patch.notes !== undefined ? patch.notes : (row.notes ?? null),
      });
      await onDataUpdated();
    } catch (err) {
      if (normalizeIpcError(err).code === "locked") {
        onLockedError();
        return false;
      }
      throw err;
    }
  };

  const handleDeletePay = async (id: number) => {
    if (deleteBusyRef.current) return;
    const startEpoch = lockEpochRef.current;
    deleteBusyRef.current = true;
    let startedMutation = false;
    try {
      const target = selectedYear?.payments.find((p) => p.id === id);
      if (
        !(await confirm({
          message: target
            ? t("confirm-delete-named-prompt", { name: formatDate(target.paid_on) })
            : t("confirm-delete-prompt"),
          confirmBeforeDelete,
        }))
      ) {
        return;
      }
      if (!mountedRef.current || lockEpochRef.current !== startEpoch) return;
      startedMutation = true;
      setPayBusy(true);
      setBanner(null);
      await client.deleteTaxPayment(id);
      if (!mountedRef.current || lockEpochRef.current !== startEpoch) return;
      if (editingPayId === id) resetPayForm();
      await onDataUpdated();
      if (!mountedRef.current || lockEpochRef.current !== startEpoch) return;
      pushToast({ kind: "success", text: t("tax-pay-deleted") });
    } catch (err) {
      if (mountedRef.current && lockEpochRef.current === startEpoch) handleError(err);
    } finally {
      if (lockEpochRef.current === startEpoch) {
        deleteBusyRef.current = false;
        if (startedMutation && mountedRef.current) setPayBusy(false);
      }
    }
  };

  const resetLinkForm = () => {
    setEditingLinkId(null);
    setEditingLinkVersion(1);
    setLinkLabel("");
    setLinkUrl("");
    setLinkPersonId("");
    setLinkAttachYear(true);
    setLinkNotes("");
  };

  const startEditLink = (lk: PinnedLinkDto) => {
    setEditingLinkId(lk.id);
    setEditingLinkVersion(lk.version);
    setLinkLabel(lk.label);
    setLinkUrl(lk.url);
    setLinkPersonId(lk.person_id != null ? String(lk.person_id) : "");
    setLinkAttachYear(lk.tax_year_id != null);
    setLinkNotes(lk.notes ?? "");
  };

  const handleSubmitLink = async (e: FormEvent) => {
    e.preventDefault();
    if (!linkLabel.trim() || !linkUrl.trim()) return;
    const startEpoch = lockEpochRef.current;
    setLinkBusy(true);
    setBanner(null);
    try {
      const taxYearId = linkAttachYear && selectedYear ? selectedYear.id : null;
      if (editingLinkId !== null) {
        const updated = await client.updatePinnedLink({
          id: editingLinkId,
          expected_version: editingLinkVersion,
          label: linkLabel.trim(),
          url: linkUrl.trim(),
          tax_year_id: taxYearId,
          person_id: linkPersonId ? Number(linkPersonId) : null,
          notes: linkNotes.trim() || null,
        });
        if (!mountedRef.current || lockEpochRef.current !== startEpoch) return;
        resetLinkForm();
        await onDataUpdated();
        if (!mountedRef.current || lockEpochRef.current !== startEpoch) return;
        pushToast({ kind: "success", text: t("tax-link-updated", { label: updated.label }) });
      } else {
        const created = await client.createPinnedLink({
          label: linkLabel.trim(),
          url: linkUrl.trim(),
          tax_year_id: taxYearId,
          person_id: linkPersonId ? Number(linkPersonId) : null,
          notes: linkNotes.trim() || null,
        });
        if (!mountedRef.current || lockEpochRef.current !== startEpoch) return;
        resetLinkForm();
        await onDataUpdated();
        if (!mountedRef.current || lockEpochRef.current !== startEpoch) return;
        pushToast({ kind: "success", text: t("tax-link-created", { label: created.label }) });
      }
    } catch (err) {
      if (mountedRef.current && lockEpochRef.current === startEpoch) handleError(err);
    } finally {
      if (mountedRef.current && lockEpochRef.current === startEpoch) setLinkBusy(false);
    }
  };

  const handleDeleteLink = async (id: number) => {
    if (deleteBusyRef.current) return;
    const startEpoch = lockEpochRef.current;
    deleteBusyRef.current = true;
    let startedMutation = false;
    try {
      const target = pinnedLinks.find((l) => l.id === id);
      if (
        !(await confirm({
          message: target
            ? t("confirm-delete-named-prompt", { name: target.label })
            : t("confirm-delete-prompt"),
          confirmBeforeDelete,
        }))
      ) {
        return;
      }
      if (!mountedRef.current || lockEpochRef.current !== startEpoch) return;
      startedMutation = true;
      setLinkBusy(true);
      setBanner(null);
      await client.deletePinnedLink(id);
      if (!mountedRef.current || lockEpochRef.current !== startEpoch) return;
      if (editingLinkId === id) resetLinkForm();
      await onDataUpdated();
      if (!mountedRef.current || lockEpochRef.current !== startEpoch) return;
      pushToast({ kind: "success", text: t("tax-link-deleted") });
    } catch (err) {
      if (mountedRef.current && lockEpochRef.current === startEpoch) handleError(err);
    } finally {
      if (lockEpochRef.current === startEpoch) {
        deleteBusyRef.current = false;
        if (startedMutation && mountedRef.current) setLinkBusy(false);
      }
    }
  };

  const yearDisplayName = (y: TaxYearDto): string => {
    const scope = y.person_name ?? t("tax-year-owner-household");
    return y.label ? `${y.year} - ${y.label} (${scope})` : `${y.year} (${scope})`;
  };
  const visibleCount = !selectedYear ? 0 : tab === "installments" ? selectedYear.installments.length
    : tab === "payments" ? filteredPayments.length : pinnedLinks.length;

  useReportGlobalPersonCounts(
    tab === "payments" && selectedYear ? paymentsInScope.length : undefined,
    tab === "payments" && selectedYear ? personCounts : undefined,
  );

  return (
    <section className="screen-shell screen-shell--fixed" data-testid="tax-screen">
      <ScreenHeader
        collapsible
        compactSummary={
          <>
            <span className="tag-badge">{selectedYear ? yearDisplayName(selectedYear) : activeYear}</span>
            <span className="tag-badge">{t("register-row-count", { count: visibleCount })}</span>
            {summaryMetrics && (
              <>
                <HeaderSummaryAmount
                  label={t(paymentsAreFiltered ? "tax-summary-filtered-paid" : "tax-summary-net-paid")}
                  getMinor={() => summaryMetrics.totalNetPaidMinor}
                  currency={reportingCurrency}
                  scale={reportingScale}
                  maskAmounts={maskAmounts}
                />
                <HeaderSummaryAmount
                  label={t(paymentsAreFiltered ? "tax-summary-year-due" : "tax-summary-total-due")}
                  getMinor={() => summaryMetrics.hasUnknownInstallments ? null : summaryMetrics.totalDueMinor}
                  currency={reportingCurrency}
                  scale={reportingScale}
                  maskAmounts={maskAmounts}
                />
              </>
            )}
          </>
        }
        title={t("tax-title")}
        subtitle={t("tax-subtitle")}
        actions={
          <div className="row-wrap">
            <CollapsibleHeaderSection>
              <div
                className="month-stepper"
                role="group"
                aria-label={t("tax-year-stepper-aria")}
                data-testid="tax-year-stepper"
              >
                <button
                  type="button"
                  className="month-stepper-btn"
                  disabled={activeYear <= MIN_TAX_YEAR}
                  onClick={() => handleStepYear(activeYear - 1)}
                  aria-label={t("tax-year-prev")}
                  title={t("tax-year-prev")}
                  data-testid="tax-year-prev"
                >
                  <span aria-hidden="true">&lsaquo;</span> {t("tax-year-prev")}
                </button>
                <div className="month-stepper-pickers">
                  <YearStepperInput
                    min={MIN_TAX_YEAR}
                    max={MAX_TAX_YEAR}
                    value={activeYear}
                    ariaLabel={t("tax-year-number")}
                    testId="tax-year-input"
                    onCommit={handleStepYear}
                  />
                </div>
                <button
                  type="button"
                  className="month-stepper-btn"
                  disabled={activeYear >= MAX_TAX_YEAR}
                  onClick={() => handleStepYear(activeYear + 1)}
                  aria-label={t("tax-year-next")}
                  title={t("tax-year-next")}
                  data-testid="tax-year-next"
                >
                  {t("tax-year-next")} <span aria-hidden="true">&rsaquo;</span>
                </button>
                <button
                  type="button"
                  className="month-stepper-current"
                  disabled={isCurrentTaxYear || parsedTodayYear === null}
                  onClick={() => {
                    if (parsedTodayYear !== null) {
                      handleStepYear(parsedTodayYear);
                    }
                  }}
                  aria-label={t("tax-year-current")}
                  title={t("tax-year-current")}
                  data-testid="tax-year-current"
                >
                  {t("tax-year-current")}
                </button>
              </div>
              {taxYears.length > 0 && (
                <>
                  <label style={{ display: "inline-flex", alignItems: "center", gap: "6px" }}>
                    <span className="field-hint">{t("tax-year-select")}</span>
                    <select
                      aria-label={t("tax-year-select")}
                      value={selectedYear?.id ?? ""}
                      onChange={(e) => handleSelectTaxYearRecord(Number(e.target.value))}
                      data-testid="tax-year-selector"
                      data-search-record={selectedYear ? `tax_year:${selectedYear.id}` : undefined}
                    >
                      {taxYears.map((y) => (
                        <option key={y.id} value={y.id}>
                          {yearDisplayName(y)}
                        </option>
                      ))}
                    </select>
                  </label>
                  {selectedYear && (
                    <LedgerWriteButton
                      type="button"
                      className="btn-sm btn-danger"
                      disabled={yearBusy}
                      onClick={() => void handleDeleteTaxYear(selectedYear.id)}
                    >
                      {t("nw-action-delete")}
                    </LedgerWriteButton>
                  )}
                </>
              )}
            </CollapsibleHeaderSection>
            {tab === "payments" && onChangeViewMode && (
              <ViewModeToggle
                mode={viewMode}
                onChange={onChangeViewMode}
                testId="tax-view-mode"
              />
            )}
          </div>
        }
      />

      <StatusBanner banner={banner} onDismiss={() => setBanner(null)} testId="tax-banner" />

      <CollapsibleHeaderSection>
        {/* Create tax year panel */}
        <LedgerWriteForm
          className="nw-chart-card"
          onSubmit={(e) => void handleCreateTaxYear(e)}
          data-testid="tax-create-year-form"
        >
          <strong>{t("tax-year-create-title")}</strong>
          <div className="inv-detail-editor inv-detail-editor--flush">
            <div className="field-group">
              <label htmlFor="tax-yr-num">{t("tax-year-number")}</label>
              <input
                id="tax-yr-num"
                type="number"
                required
                value={newYearNum}
                onChange={(e) => setNewYearNum(e.target.value)}
              />
            </div>
            <div className="field-group">
              <label htmlFor="tax-yr-owner">{t("tax-year-owner")}</label>
              <select
                id="tax-yr-owner"
                value={newYearPersonId}
                onChange={(e) => setNewYearPersonId(e.target.value)}
              >
                <option value="">{t("tax-year-owner-household")}</option>
                {activePeople.map((p) => (
                  <option key={p.id} value={String(p.id)}>
                    {p.preferred_name}
                  </option>
                ))}
              </select>
            </div>
            <div className="field-group">
              <label htmlFor="tax-yr-label">{t("tax-year-label")}</label>
              <input
                id="tax-yr-label"
                type="text"
                value={newYearLabel}
                onChange={(e) => setNewYearLabel(e.target.value)}
              />
            </div>
            <label className="checkbox-row">
              <input
                type="checkbox"
                checked={newYearSeedUs}
                onChange={(e) => setNewYearSeedUs(e.target.checked)}
              />
              <span>{t("tax-year-seed-us")}</span>
            </label>
            <button type="submit" className="btn-primary" disabled={yearBusy}>
              {t("tax-year-create-submit")}
            </button>
          </div>
        </LedgerWriteForm>
      </CollapsibleHeaderSection>
      {selectedYear && summaryMetrics ? (
        <>
          <CollapsibleHeaderSection>
            {!globalPersonFilter?.hideLocalPersonFilter && filterPeople.length > 0 && (
              <PersonFilterBar
                people={filterPeople}
                selectedPersonId={selectedPersonId}
                allLabel={t("tax-person-filter-all")}
                ariaLabel={t("tax-person-filter-aria")}
                onSelectPerson={handleSelectPerson}
                toggleOffOnReselect
                testId="tax-person-filter-bar"
                chipDataAttr="person"
                totalCount={selectedYear.payments.length}
                countsByPersonId={personCounts}
              />
            )}

            <TaxPaymentsKpiStrip
              payments={jurisdictionFilteredPayments}
              reportingCurrency={reportingCurrency}
              reportingScale={reportingScale}
              maskAmounts={maskAmounts}
              selectedQuarter={selectedQuarter}
              onSelectQuarter={handleSelectQuarter}
            />

            <TaxJurisdictionStrip
              payments={personFilteredPayments}
              reportingCurrency={reportingCurrency}
              reportingScale={reportingScale}
              maskAmounts={maskAmounts}
              selectedJurisdiction={selectedJurisdiction}
              onSelectJurisdiction={handleSelectJurisdiction}
              resolveContext={jurisdictionResolveContext}
            />

            {/* Year summary strip */}
            <div className="nw-chart-card" data-testid="tax-year-summary">
              <div className="footer-metrics">
                <div className="metric-item" data-testid="tax-summary-total-due">
                  <span className="metric-label">{t(paymentsAreFiltered ? "tax-summary-year-due" : "tax-summary-total-due")}</span>
                  {summaryMetrics.hasUnknownInstallments || summaryMetrics.totalDueMinor == null ? (
                    <span className="metric-value">{t("tax-unknown")}</span>
                  ) : (
                    <MaskedMoneyValue
                      valueMinor={summaryMetrics.totalDueMinor}
                      currency={reportingCurrency}
                      scale={reportingScale}
                      maskAmounts={maskAmounts}
                      className="metric-value"
                    />
                  )}
                  {summaryMetrics.hasUnknownInstallments && (
                    <MaskedValue
                      value={t("tax-summary-known-due", {
                        amount: formatMoney(
                          summaryMetrics.knownDueMinor,
                          reportingCurrency,
                          reportingScale,
                        ),
                      })}
                      masked={maskAmounts}
                      className="field-hint mono-num"
                    />
                  )}
                </div>

                <div className="metric-item" data-testid="tax-summary-net-paid">
                  <span className="metric-label">{t(paymentsAreFiltered ? "tax-summary-filtered-paid" : "tax-summary-net-paid")}</span>
                  <MaskedMoneyValue
                    valueMinor={summaryMetrics.totalNetPaidMinor}
                    currency={reportingCurrency}
                    scale={reportingScale}
                    maskAmounts={maskAmounts}
                    className="metric-value"
                  />
                </div>

                <div className="metric-item" data-testid="tax-summary-fees">
                  <span className="metric-label">{t(paymentsAreFiltered ? "tax-summary-filtered-fees" : "tax-summary-fees")}</span>
                  <MaskedMoneyValue
                    valueMinor={summaryMetrics.totalFeesMinor}
                    currency={reportingCurrency}
                    scale={reportingScale}
                    maskAmounts={maskAmounts}
                    className="metric-value"
                  />
                </div>

                <div className="metric-item" data-testid="tax-summary-out-of-pocket">
                  <span className="metric-label">{t(paymentsAreFiltered ? "tax-summary-filtered-outlay" : "tax-summary-out-of-pocket")}</span>
                  <MaskedMoneyValue
                    valueMinor={summaryMetrics.totalGrossPaidMinor}
                    currency={reportingCurrency}
                    scale={reportingScale}
                    maskAmounts={maskAmounts}
                    className="metric-value"
                  />
                </div>

                <div className="metric-item" data-testid="tax-summary-remaining">
                  <span className="metric-label">{t(paymentsAreFiltered ? "tax-summary-year-remaining" : "tax-summary-remaining")}</span>
                  {summaryMetrics.remainingDueMinor != null ? (
                    <MaskedMoneyValue
                      valueMinor={summaryMetrics.remainingDueMinor}
                      currency={reportingCurrency}
                      scale={reportingScale}
                      maskAmounts={maskAmounts}
                      className="metric-value"
                    />
                  ) : (
                    <span className="metric-value">{t("tax-unknown")}</span>
                  )}
                  <span className="field-hint">
                    {t("tax-summary-months-left", { months: selectedYear.months_left })}
                  </span>
                </div>

                <div className="metric-item" data-testid="tax-summary-credit">
                  <span className="metric-label">{t(paymentsAreFiltered ? "tax-summary-year-credit" : "tax-summary-credit")}</span>
                  <MaskedMoneyValue
                    valueMinor={summaryMetrics.yearCreditMinor}
                    currency={reportingCurrency}
                    scale={reportingScale}
                    maskAmounts={maskAmounts}
                    className="metric-value"
                  />
                </div>
              </div>
            </div>
          </CollapsibleHeaderSection>

          <TabBar
            ariaLabel={t("tax-title")}
            activeTab={tab}
            tabs={[
              {
                id: "installments" as const,
                label: t("tax-tab-installments"),
                count: selectedYear.installments.length,
              },
              {
                id: "payments" as const,
                label: t("tax-tab-payments"),
                count: personFilteredPayments.length,
              },
              { id: "links" as const, label: t("tax-tab-links"), count: pinnedLinks.length },
            ]}
            onSelect={setTab}
          />

          <div className="nw-scroll">
            {tab === "installments" && (
              <>
                <LedgerWriteForm
                  className="nw-chart-card"
                  onSubmit={(e) => void handleAddInst(e)}
                  data-testid="tax-inst-form"
                >
                  <strong>
                    {t("tax-inst-add-title")}
                  </strong>
                  <div className="inv-detail-editor inv-detail-editor--flush">
                    <div className="field-group">
                      <label htmlFor="tax-inst-period">{t("tax-inst-period")}</label>
                      <input
                        id="tax-inst-period"
                        type="text"
                        required
                        value={addInstPeriod}
                        onChange={(e) => setAddInstPeriod(e.target.value)}
                      />
                    </div>
                    <div className="field-group">
                      <label htmlFor="tax-inst-due">{t("tax-inst-due-date")}</label>
                      <DateInputWithToday
                        id="tax-inst-due"
                        required
                        today={today}
                        disabled={instBusy}
                        value={addInstDueDate}
                        onChange={setAddInstDueDate}
                      />
                    </div>
                    <div className="field-group">
                      <label htmlFor="tax-inst-amt">{t("tax-inst-amount-due")}</label>
                      <input
                        id="tax-inst-amt"
                        type="text"
                        value={addInstAmountDue}
                        onChange={(e) => setAddInstAmountDue(e.target.value)}
                      />
                    </div>
                    <div className="field-group">
                      <label htmlFor="tax-inst-notes">{t("col-notes")}</label>
                      <input
                        id="tax-inst-notes"
                        type="text"
                        value={addInstNotes}
                        onChange={(e) => setAddInstNotes(e.target.value)}
                      />
                    </div>
                    <button type="submit" className="btn-primary" disabled={instBusy}>
                      {t("dialog-save")}
                    </button>
                  </div>
                </LedgerWriteForm>

                {selectedYear.installments.length === 0 ? (
                  <EmptyState message={t("tax-inst-empty")} />
                ) : (
                  selectedYear.installments.map((inst) => (
                    <article
                      key={inst.id}
                      className="inv-card"
                      data-testid={`tax-inst-row-${inst.id}`}
                      onContextMenu={(e) =>
                        openContextMenu(e, [
                          {
                            id: "edit",
                            requiresWrite: true,
                            label: t("ctx-edit"),
                            disabled: instBusy,
                            onSelect: () => startEditInst(inst),
                          },
                          {
                            id: "copy",
                            label: t("ctx-copy"),
                            onSelect: () => {
                              void copyPlainText(
                                maskAmounts || inst.amount_due_minor == null
                                  ? `${inst.period_label} (${formatDate(inst.due_date)})`
                                  : `${inst.period_label} (${formatDate(inst.due_date)}): ${formatMoney(inst.amount_due_minor, reportingCurrency, reportingScale)}`,
                              );
                            },
                          },
                          { id: "div-del", kind: "divider" },
                          {
                            id: "delete",
                            requiresWrite: true,
                            label: t("ctx-delete"),
                            danger: true,
                            disabled: instBusy,
                            onSelect: () => handleDeleteInst(inst.id),
                          },
                        ])
                      }
                    >
                      {editingInstId === inst.id ? (
                        <LedgerWriteForm
                          className="inline-edit-form-highlight"
                          data-testid={`tax-inst-edit-form-${inst.id}`}
                          onSubmit={(e) => void handleEditInst(e)}
                          onKeyDown={(e) => {
                            if (e.key === "Escape" && !instBusy) {
                              e.preventDefault();
                              e.stopPropagation();
                              resetInstForm();
                            }
                          }}
                        >
                          <strong>{t("tax-inst-edit-title")}</strong>
                          <div className="inv-detail-editor inv-detail-editor--flush">
                            <div className="field-group">
                              <label htmlFor={`tax-inst-edit-period-${inst.id}`}>{t("tax-inst-period")}</label>
                              <input
                                id={`tax-inst-edit-period-${inst.id}`}
                                type="text"
                                required
                                autoFocus
                                disabled={instBusy}
                                value={instPeriod}
                                onChange={(e) => setInstPeriod(e.target.value)}
                              />
                            </div>
                            <div className="field-group">
                              <label htmlFor={`tax-inst-edit-due-${inst.id}`}>{t("tax-inst-due-date")}</label>
                              <DateInputWithToday
                                id={`tax-inst-edit-due-${inst.id}`}
                                required
                                disabled={instBusy}
                                value={instDueDate}
                                onChange={setInstDueDate}
                                today={today}
                              />
                            </div>
                            <div className="field-group">
                              <label htmlFor={`tax-inst-edit-amt-${inst.id}`}>{t("tax-inst-amount-due")}</label>
                              <input
                                id={`tax-inst-edit-amt-${inst.id}`}
                                type="text"
                                disabled={instBusy}
                                value={instAmountDue}
                                onChange={(e) => setInstAmountDue(e.target.value)}
                              />
                            </div>
                            <div className="field-group">
                              <label htmlFor={`tax-inst-edit-notes-${inst.id}`}>{t("col-notes")}</label>
                              <input
                                id={`tax-inst-edit-notes-${inst.id}`}
                                type="text"
                                disabled={instBusy}
                                value={instNotes}
                                onChange={(e) => setInstNotes(e.target.value)}
                              />
                            </div>
                            <div className="btn-row">
                              <button type="button" className="btn-subtle" disabled={instBusy} onClick={resetInstForm}>
                                {t("dialog-cancel")}
                              </button>
                              <button type="submit" className="btn-primary" disabled={instBusy} aria-busy={instBusy || undefined}>
                                {t("dialog-save")}
                              </button>
                            </div>
                          </div>
                        </LedgerWriteForm>
                      ) : (
                        <>
                          <div className="inv-card-header">
                            <div className="row-wrap">
                              <strong>{inst.period_label}</strong>
                              <span className="tag-badge mono-num">{formatDate(inst.due_date)}</span>
                              <span
                                className={`status-badge ${
                                  inst.settled ? "status-badge--fresh" : "status-badge--unknown"
                                }`}
                                data-testid={`tax-inst-status-${inst.id}`}
                              >
                                <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
                                  {inst.settled ? (
                                    <circle cx="5" cy="5" r="4" fill="currentColor" />
                                  ) : (
                                    <rect
                                      x="2"
                                      y="2"
                                      width="6"
                                      height="6"
                                      fill="none"
                                      stroke="currentColor"
                                      strokeWidth="1.5"
                                    />
                                  )}
                                </svg>
                                <span>
                                  {inst.settled ? t("tax-inst-settled") : t("tax-inst-not-settled")}
                                </span>
                              </span>
                            </div>
                            <div className="btn-row">
                              <LedgerWriteButton
                                type="button"
                                className="btn-sm"
                                disabled={instBusy}
                                onClick={() => startEditInst(inst)}
                              >
                                {t("lp-prop-edit-btn")}
                              </LedgerWriteButton>
                              <LedgerWriteButton
                                type="button"
                                className="btn-sm btn-danger"
                                disabled={instBusy}
                                onClick={() => void handleDeleteInst(inst.id)}
                              >
                                {t("nw-action-delete")}
                              </LedgerWriteButton>
                            </div>
                          </div>

                          <div className="inv-amounts-row">
                            <div>
                              <div className="metric-label">{t("tax-inst-amount-due")}</div>
                              <div data-testid={`tax-inst-due-${inst.id}`}>
                                {inst.amount_due_minor != null ? (
                                  <MaskedMoneyValue
                                    valueMinor={inst.amount_due_minor}
                                    currency={reportingCurrency}
                                    scale={reportingScale}
                                    maskAmounts={maskAmounts}
                                  />
                                ) : (
                                  <span className="mono-num">{t("tax-unknown")}</span>
                                )}
                              </div>
                            </div>
                            <div>
                              <div className="metric-label">{t("tax-inst-allocated-net")}</div>
                              <MaskedMoneyValue
                                as="div"
                                valueMinor={inst.allocated_net_minor}
                                currency={reportingCurrency}
                                scale={reportingScale}
                                maskAmounts={maskAmounts}
                                testId={`tax-inst-alloc-${inst.id}`}
                              />
                              <div>
                                <MaskedValue
                                  value={t("tax-inst-linked-unlinked", {
                                    linked: formatMoney(
                                      inst.linked_net_minor,
                                      reportingCurrency,
                                      reportingScale,
                                    ),
                                    unlinked: formatMoney(
                                      inst.unlinked_applied_minor,
                                      reportingCurrency,
                                      reportingScale,
                                    ),
                                  })}
                                  masked={maskAmounts}
                                  className="field-hint mono-num"
                                  testId={`tax-inst-linked-${inst.id}`}
                                />
                              </div>
                            </div>
                            <div>
                              <div className="metric-label">{t("tax-inst-remainder")}</div>
                              <div
                                style={{ fontWeight: 700 }}
                                data-testid={`tax-inst-rem-${inst.id}`}
                              >
                                {inst.remainder_minor != null ? (
                                  <MaskedMoneyValue
                                    valueMinor={inst.remainder_minor}
                                    currency={reportingCurrency}
                                    scale={reportingScale}
                                    maskAmounts={maskAmounts}
                                  />
                                ) : (
                                  <span className="mono-num">{t("tax-unknown")}</span>
                                )}
                              </div>
                            </div>
                          </div>
                        </>
                      )}
                    </article>
                  ))
                )}
              </>
            )}

            {tab === "payments" && (
              <>
                <CollapsibleFormCard
                  title={
                    editingPayId !== null ? t("tax-pay-edit-title") : t("tax-pay-add-title")
                  }
                  toggleLabel={
                    payFormExpanded
                      ? t("tax-pay-form-toggle-hide")
                      : t("tax-pay-form-toggle-add")
                  }
                  badgeText={
                    editingPayId !== null ? t("collapsible-editing-badge") : undefined
                  }
                  expanded={payFormExpanded}
                  onExpandedChange={(next) => {
                    setPayFormExpanded(next);
                    if (!next && editingPayId !== null) {
                      resetPayForm();
                    }
                  }}
                  testId="tax-pay-form-card"
                  toggleTestId="toggle-tax-pay-form"
                  lockEpoch={lockEpoch}
                  autoFocusFirstInput={true}
                  focusRequestKey={editingPayId !== null ? payEditFocusSeq : 0}
                >
                  <LedgerWriteForm
                    onSubmit={(e) => void handleSubmitPay(e)}
                    data-testid="tax-pay-form"
                  >
                    <div className="field-hint" data-testid="tax-pay-fee-help">
                      {t("tax-pay-fee-help")}
                    </div>
                    <div className="inv-detail-editor inv-detail-editor--flush">
                    <div className="field-group">
                      <label htmlFor="tax-pay-inst">{t("tax-pay-installment")}</label>
                      <select
                        id="tax-pay-inst"
                        value={payInstId}
                        onChange={(e) => setPayInstId(e.target.value)}
                      >
                        <option value="">{t("tax-pay-installment-unlinked")}</option>
                        {selectedYear.installments.map((inst) => (
                          <option key={inst.id} value={String(inst.id)}>
                            {inst.period_label} ({inst.due_date})
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="field-group">
                      <label htmlFor="tax-pay-date">{t("tax-pay-date")}</label>
                      <DateInputWithToday
                        id="tax-pay-date"
                        required
                        value={payDate}
                        onChange={setPayDate}
                        today={today}
                        todayTestId="tax-pay-date-today"
                      />
                    </div>
                    <div className="field-group">
                      <label htmlFor="tax-pay-amount">{t("tax-pay-amount")}</label>
                      <input
                        id="tax-pay-amount"
                        type="text"
                        required
                        value={payAmount}
                        onChange={(e) => setPayAmount(e.target.value)}
                      />
                    </div>
                    <div className="field-group">
                      <label htmlFor="tax-pay-fee">{t("tax-pay-fee")}</label>
                      <input
                        id="tax-pay-fee"
                        type="text"
                        value={payFee}
                        onChange={(e) => setPayFee(e.target.value)}
                      />
                    </div>
                    <div className="field-group">
                      <label htmlFor="tax-pay-method">{t("tax-pay-method")}</label>
                      <select
                        id="tax-pay-method"
                        value={payMethodId}
                        onChange={(e) => setPayMethodId(e.target.value)}
                      >
                        <option value="">{t("lp-loan-linked-none")}</option>
                        {paymentMethodAccounts.map((a) => (
                          <option key={a.id} value={String(a.id)}>
                            {a.name}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="field-group">
                      <label htmlFor="tax-pay-proc">{t("tax-pay-processor")}</label>
                      <input
                        id="tax-pay-proc"
                        type="text"
                        value={payProcessor}
                        onChange={(e) => setPayProcessor(e.target.value)}
                      />
                    </div>
                    <div className="field-group">
                      <label htmlFor="tax-pay-url">{t("tax-pay-site-url")}</label>
                      <input
                        id="tax-pay-url"
                        type="url"
                        placeholder="https://..."
                        value={paySiteUrl}
                        onChange={(e) => setPaySiteUrl(e.target.value)}
                      />
                    </div>
                    <div className="field-group">
                      <label htmlFor="tax-pay-conf">{t("tax-pay-conf-input")}</label>
                      <PasswordInput
                        id="tax-pay-conf"
                        showCapsLock={false}
                        autoComplete="off"
                        inputClassName="mono-num"
                        disabled={payBusy}
                        lockEpoch={lockEpoch}
                        value={payConf}
                        onChange={setPayConf}
                      />
                      {editingPayId !== null && (
                        <label className="checkbox-row">
                          <input
                            type="checkbox"
                            checked={payClearConf}
                            onChange={(e) => {
                              payClearConfRef.current = e.target.checked;
                              setPayClearConf(e.target.checked);
                            }}
                          />
                          <span>{t("tax-pay-conf-clear")}</span>
                        </label>
                      )}
                    </div>
                    <div className="field-group">
                      <label htmlFor="tax-pay-eft">{t("tax-pay-eft-input")}</label>
                      <PasswordInput
                        id="tax-pay-eft"
                        showCapsLock={false}
                        autoComplete="off"
                        inputClassName="mono-num"
                        disabled={payBusy}
                        lockEpoch={lockEpoch}
                        value={payEft}
                        onChange={setPayEft}
                      />
                      {editingPayId !== null && (
                        <label className="checkbox-row">
                          <input
                            type="checkbox"
                            checked={payClearEft}
                            onChange={(e) => {
                              payClearEftRef.current = e.target.checked;
                              setPayClearEft(e.target.checked);
                            }}
                          />
                          <span>{t("tax-pay-eft-clear")}</span>
                        </label>
                      )}
                    </div>
                    <div className="field-group">
                      <label htmlFor="tax-pay-notes">{t("col-notes")}</label>
                      <input
                        id="tax-pay-notes"
                        type="text"
                        value={payNotes}
                        onChange={(e) => setPayNotes(e.target.value)}
                      />
                    </div>
                    <div className="btn-row">
                      {editingPayId !== null && (
                        <button type="button" className="btn-subtle" disabled={payBusy} onClick={resetPayForm}>
                          {t("dialog-cancel")}
                        </button>
                      )}
                      <button type="submit" className="btn-primary" disabled={payBusy} aria-busy={payBusy || undefined}>
                        {t("dialog-save")}
                      </button>
                    </div>
                  </div>
                  </LedgerWriteForm>
                </CollapsibleFormCard>

                {selectedJurisdiction !== null && (
                  <div
                    className="tax-quarter-filter-bar"
                    data-testid="tax-jurisdiction-filter-bar"
                  >
                    <span className="field-hint">
                      {t("tax-jurisdiction-filter-active", {
                        jurisdiction: selectedJurisdictionLabel,
                        shown: filteredPayments.length,
                        total: personFilteredPayments.length,
                      })}
                    </span>
                    <button
                      type="button"
                      className="btn-sm"
                      data-testid="tax-jurisdiction-clear-btn"
                      onClick={handleClearFilters}
                    >
                      {t("tax-filters-clear")}
                    </button>
                  </div>
                )}

                {selectedQuarter !== null && (
                  <div
                    className="tax-quarter-filter-bar"
                    data-testid="tax-quarter-filter-bar"
                  >
                    <span className="field-hint">
                      {t("tax-quarter-filter-active", {
                        quarter: selectedQuarter,
                        shown: filteredPayments.length,
                        total: jurisdictionFilteredPayments.length,
                      })}
                    </span>
                    <button
                      type="button"
                      className="btn-sm"
                      data-testid="tax-quarter-filter-clear"
                      onClick={() => handleSelectQuarter(null)}
                    >
                      {t("tax-quarter-filter-clear")}
                    </button>
                  </div>
                )}

                {viewMode === "spreadsheet" ? (
                  <div data-testid="tax-payments-spreadsheet-wrap">
                    <TaxPaymentsSpreadsheet
                      rows={filteredPayments}
                      installments={selectedYear.installments}
                      paymentMethodAccounts={paymentMethodAccounts}
                      reportingCurrency={reportingCurrency}
                      reportingScale={reportingScale}
                      maskAmounts={maskAmounts}
                      client={client}
                      lockEpoch={lockEpoch}
                      enterAdvancesRow={enterAdvancesRow}
                      onLockedError={onLockedError}
                      onUpdatePaymentInline={handleUpdatePaymentInline}
                      onEditPayment={startEditPay}
                      onDeletePayment={handleDeletePay}
                      emptyMessage={
                        selectedYear.payments.length > 0 && filteredPayments.length === 0
                          ? selectedJurisdiction !== null
                            ? t("tax-jurisdiction-empty-filtered", {
                                jurisdiction: selectedJurisdictionLabel,
                              })
                            : selectedPersonId !== null
                              ? t("tax-person-empty-filtered", {
                                  person: selectedPersonName,
                                  year: String(selectedYear.year),
                                })
                              : selectedQuarter !== null
                                ? t("tax-quarter-empty-filtered", { quarter: selectedQuarter })
                                : undefined
                          : undefined
                      }
                      emptyActionLabel={
                        selectedYear.payments.length > 0 && filteredPayments.length === 0
                          ? selectedJurisdiction !== null
                            ? t("tax-filters-clear")
                            : t("tax-filter-clear")
                          : undefined
                      }
                      onEmptyAction={
                        selectedYear.payments.length > 0 && filteredPayments.length === 0
                          ? handleClearFilters
                          : undefined
                      }
                    />
                  </div>
                ) : selectedYear.payments.length === 0 ? (
                  <EmptyState message={t("tax-pay-empty")} />
                ) : filteredPayments.length === 0 && selectedJurisdiction !== null ? (
                  <EmptyState
                    variant="filtered"
                    message={t("tax-jurisdiction-empty-filtered", {
                      jurisdiction: selectedJurisdictionLabel,
                    })}
                    actionLabel={t("tax-filters-clear")}
                    onAction={handleClearFilters}
                  />
                ) : filteredPayments.length === 0 && selectedPersonId !== null ? (
                  <EmptyState
                    variant="filtered"
                    message={t("tax-person-empty-filtered", {
                      person: selectedPersonName,
                      year: String(selectedYear.year),
                    })}
                    actionLabel={t("tax-filter-clear")}
                    onAction={handleClearFilters}
                  />
                ) : filteredPayments.length === 0 && selectedQuarter !== null ? (
                  <EmptyState
                    variant="filtered"
                    message={t("tax-quarter-empty-filtered", { quarter: selectedQuarter })}
                    actionLabel={t("sub-filter-show-all")}
                    onAction={() => handleSelectQuarter(null)}
                  />
                ) : (
                  filteredPayments.map((p) => {
                    const confReq = {
                      entity: "tax_payment" as const,
                      id: p.id,
                      field: "confirmation_number",
                    };
                    const eftReq = {
                      entity: "tax_payment" as const,
                      id: p.id,
                      field: "eft_number",
                    };
                    const totalChargedMinor = paymentTotalChargedMinor(p);
                    const feeMinorBigInt = parseStrictBigInt(p.processor_fee_minor) ?? 0n;
                    const hasProcessorFee = feeMinorBigInt > 0n;
                    const revealedConf = secretActions.isRevealed(confReq)
                      ? secretActions.getValue(confReq)
                      : null;
                    return (
                      <article
                        key={p.id}
                        className="inv-card"
                        data-testid={`tax-pay-row-${p.id}`}
                        data-search-record={`tax_payment:${p.id}`}
                        onContextMenu={(e) => {
                          const entries: ContextMenuEntry[] = [
                            {
                              id: "edit",
                              requiresWrite: true,
                              label: t("ctx-edit"),
                              onSelect: () => startEditPay(p),
                            },
                            {
                              id: "copy",
                              label: t("ctx-copy"),
                              onSelect: () => {
                                void copyPlainText(
                                  maskAmounts
                                    ? formatDate(p.paid_on)
                                    : `${formatDate(p.paid_on)}: ${formatMoney(p.amount_minor, reportingCurrency, reportingScale)}`,
                                );
                              },
                            },
                            { id: "div-del", kind: "divider" },
                            {
                              id: "delete",
                              requiresWrite: true,
                              label: t("ctx-delete"),
                              danger: true,
                              onSelect: () => handleDeletePay(p.id),
                            },
                          ];
                          openContextMenu(e, entries);
                        }}
                      >
                        <div className="inv-card-header">
                          <div className="row-wrap">
                            <strong className="mono-num">{formatDate(p.paid_on)}</strong>
                            <span className="tag-badge">
                              {p.installment_label ?? t("tax-pay-installment-unlinked")}
                            </span>
                            {p.method_account_name && (
                              <span className="tag-badge">{p.method_account_name}</span>
                            )}
                            {p.processor_name && (
                              <span className="tag-badge">{p.processor_name}</span>
                            )}
                            <TaxRefCopyPill
                              hasConfirmationNumber={p.has_confirmation_number}
                              paymentId={p.id}
                              revealedValue={revealedConf}
                              client={client}
                              lockEpoch={lockEpoch}
                              onLockedError={onLockedError}
                              testId={`tax-copy-ref-${p.id}`}
                            />
                          </div>
                          <div className="btn-row">
                            {p.site_url && (
                              <button
                                type="button"
                                className="btn-sm"
                                onClick={() => void handleOpenExternalUrl(p.site_url!)}
                              >
                                {t("bgt-link-open")}
                              </button>
                            )}
                            <LedgerWriteButton
                              type="button"
                              className="btn-sm"
                              onClick={() => startEditPay(p)}
                            >
                              {t("lp-prop-edit-btn")}
                            </LedgerWriteButton>
                            <LedgerWriteButton
                              type="button"
                              className="btn-sm btn-danger"
                              disabled={payBusy}
                              onClick={() => void handleDeletePay(p.id)}
                            >
                              {t("nw-action-delete")}
                            </LedgerWriteButton>
                          </div>
                        </div>

                        <div className="tax-amount-badges" data-testid={`tax-pay-badges-${p.id}`}>
                          <span
                            className="badge badge--fresh tax-amount-badge"
                            data-testid={`tax-badge-credited-${p.id}`}
                          >
                            <span>{t("tax-badge-credited")}</span>
                            <MaskedMoneyValue
                              valueMinor={p.amount_minor}
                              currency={reportingCurrency}
                              scale={reportingScale}
                              maskAmounts={maskAmounts}
                            />
                          </span>
                          {!maskAmounts &&
                            (hasProcessorFee ? (
                              <span
                                className="badge badge--aging tax-fee-pill"
                                title={t("tax-fee-on-top-tooltip")}
                                data-testid={`tax-badge-fee-${p.id}`}
                              >
                                <span>+</span>
                                <MaskedMoneyValue
                                  valueMinor={p.processor_fee_minor}
                                  currency={reportingCurrency}
                                  scale={reportingScale}
                                  maskAmounts={maskAmounts}
                                />
                                <span>{t("tax-badge-fee-on-top")}</span>
                              </span>
                            ) : (
                              <span
                                className="badge badge--fresh tax-fee-pill"
                                data-testid={`tax-badge-no-fee-${p.id}`}
                              >
                                {t("tax-badge-no-fee")}
                              </span>
                            ))}
                          <span
                            className="tag-badge tax-outlay-badge"
                            data-testid={`tax-badge-outlay-${p.id}`}
                          >
                            <span>{t("tax-kpi-outlay")}</span>
                            <MaskedMoneyValue
                              valueMinor={totalChargedMinor}
                              currency={reportingCurrency}
                              scale={reportingScale}
                              maskAmounts={maskAmounts}
                            />
                          </span>
                        </div>

                        <div className="inv-amounts-row">
                          <div>
                            <div className="metric-label">{t("tax-pay-amount")}</div>
                            <div data-testid={`tax-pay-amount-${p.id}`}>
                              <MaskedMoneyValue
                                valueMinor={p.amount_minor}
                                currency={reportingCurrency}
                                scale={reportingScale}
                                maskAmounts={maskAmounts}
                              />
                            </div>
                          </div>
                          <div>
                            <div className="metric-label">{t("tax-pay-fee")}</div>
                            <div data-testid={`tax-pay-fee-${p.id}`}>
                              <MaskedMoneyValue
                                valueMinor={p.processor_fee_minor}
                                currency={reportingCurrency}
                                scale={reportingScale}
                                maskAmounts={maskAmounts}
                              />
                            </div>
                          </div>
                          <div>
                            <div className="metric-label">{t("tax-pay-total-charged")}</div>
                            <div
                              style={{ fontWeight: 700 }}
                              data-testid={`tax-pay-total-${p.id}`}
                            >
                              <MaskedMoneyValue
                                valueMinor={totalChargedMinor}
                                currency={reportingCurrency}
                                scale={reportingScale}
                                maskAmounts={maskAmounts}
                              />
                            </div>
                          </div>
                          <div>
                            <div className="metric-label">{t("tax-pay-net")}</div>
                            <div
                              style={{ fontWeight: 700 }}
                              data-testid={`tax-pay-net-${p.id}`}
                            >
                              <MaskedMoneyValue
                                valueMinor={p.net_minor}
                                currency={reportingCurrency}
                                scale={reportingScale}
                                maskAmounts={maskAmounts}
                              />
                            </div>
                          </div>
                        </div>

                        <div className="secret-box">
                          <SecretFieldControl
                            layout="inline"
                            label={t("tax-pay-conf")}
                            hasSecret={p.has_confirmation_number}
                            isRevealed={secretActions.isRevealed(confReq)}
                            revealedValue={secretActions.getValue(confReq)}
                            valueTestId={`tax-pay-conf-${p.id}`}
                            revealTestId={`reveal-tax-conf-${p.id}`}
                            revealBusy={secretActions.isRevealBusy(confReq)}
                            copyBusy={secretActions.isCopyBusy(confReq)}
                            copiedSecondsLeft={secretActions.copiedSecondsLeftFor(confReq)}
                            revealedSecondsLeft={secretActions.revealedSecondsLeftFor(confReq)}
                            onToggleReveal={() => void secretActions.toggleReveal(confReq)}
                            onCopy={() => void secretActions.copySecret(confReq)}
                          />
                          <SecretFieldControl
                            layout="inline"
                            label={t("tax-pay-eft")}
                            hasSecret={p.has_eft_number}
                            isRevealed={secretActions.isRevealed(eftReq)}
                            revealedValue={secretActions.getValue(eftReq)}
                            valueTestId={`tax-pay-eft-${p.id}`}
                            revealTestId={`reveal-tax-eft-${p.id}`}
                            revealBusy={secretActions.isRevealBusy(eftReq)}
                            copyBusy={secretActions.isCopyBusy(eftReq)}
                            copiedSecondsLeft={secretActions.copiedSecondsLeftFor(eftReq)}
                            revealedSecondsLeft={secretActions.revealedSecondsLeftFor(eftReq)}
                            onToggleReveal={() => void secretActions.toggleReveal(eftReq)}
                            onCopy={() => void secretActions.copySecret(eftReq)}
                          />
                        </div>
                      </article>
                    );
                  })
                )}
              </>
            )}

            {tab === "links" && (
              <>
                <LedgerWriteForm
                  className="nw-chart-card"
                  onSubmit={(e) => void handleSubmitLink(e)}
                  data-testid="tax-link-form"
                >
                  <strong>
                    {editingLinkId !== null ? t("tax-link-edit-title") : t("tax-link-add-title")}
                  </strong>
                  <div className="inv-detail-editor inv-detail-editor--flush">
                    <div className="field-group">
                      <label htmlFor="tax-lk-label">{t("tax-link-label")}</label>
                      <input
                        id="tax-lk-label"
                        type="text"
                        required
                        value={linkLabel}
                        onChange={(e) => setLinkLabel(e.target.value)}
                      />
                    </div>
                    <div className="field-group">
                      <label htmlFor="tax-lk-url">{t("tax-link-url")}</label>
                      <input
                        id="tax-lk-url"
                        type="url"
                        required
                        placeholder="https://..."
                        value={linkUrl}
                        onChange={(e) => setLinkUrl(e.target.value)}
                      />
                    </div>
                    <div className="field-group">
                      <label htmlFor="tax-lk-person">{t("tax-link-person")}</label>
                      <select
                        id="tax-lk-person"
                        value={linkPersonId}
                        onChange={(e) => setLinkPersonId(e.target.value)}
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
                      <label htmlFor="tax-lk-notes">{t("col-notes")}</label>
                      <input
                        id="tax-lk-notes"
                        type="text"
                        value={linkNotes}
                        onChange={(e) => setLinkNotes(e.target.value)}
                      />
                    </div>
                    <label className="checkbox-row">
                      <input
                        type="checkbox"
                        checked={linkAttachYear}
                        onChange={(e) => setLinkAttachYear(e.target.checked)}
                      />
                      <span>{t("tax-link-scope-year")}</span>
                    </label>
                    <div className="btn-row">
                      {editingLinkId !== null && (
                        <button type="button" className="btn-subtle" disabled={linkBusy} onClick={resetLinkForm}>
                          {t("dialog-cancel")}
                        </button>
                      )}
                      <button type="submit" className="btn-primary" disabled={linkBusy} aria-busy={linkBusy || undefined}>
                        {t("dialog-save")}
                      </button>
                    </div>
                  </div>
                </LedgerWriteForm>

                {pinnedLinks.length === 0 ? (
                  <EmptyState message={t("tax-link-empty")} />
                ) : (
                  pinnedLinks.map((lk) => (
                    <article
                      key={lk.id}
                      className="inv-card"
                      data-testid={`tax-pinned-link-${lk.id}`}
                      data-search-record={`pinned_link:${lk.id}`}
                    >
                      <div className="inv-card-header">
                        <div className="row-wrap">
                          <strong>{lk.label}</strong>
                          <span className="field-hint mono-num">{lk.url}</span>
                          {lk.person_name && <span className="tag-badge">{lk.person_name}</span>}
                        </div>
                        <div className="btn-row">
                          <button
                            type="button"
                            className="btn-sm"
                            onClick={() => void handleOpenExternalUrl(lk.url)}
                          >
                            {t("bgt-link-open")}
                          </button>
                          <LedgerWriteButton
                            type="button"
                            className="btn-sm"
                            onClick={() => startEditLink(lk)}
                          >
                            {t("lp-prop-edit-btn")}
                          </LedgerWriteButton>
                          <LedgerWriteButton
                            type="button"
                            className="btn-sm btn-danger"
                            disabled={linkBusy}
                            onClick={() => void handleDeleteLink(lk.id)}
                          >
                            {t("nw-action-delete")}
                          </LedgerWriteButton>
                        </div>
                      </div>
                      {lk.notes && <div className="field-hint">{lk.notes}</div>}
                    </article>
                  ))
                )}
              </>
            )}
          </div>
        </>
      ) : (
        <EmptyState
          message={
            taxYears.length > 0
              ? t("tax-year-empty-for-year", { year: String(activeYear) })
              : t("tax-years-empty")
          }
        />
      )}
    </section>
  );
});
