import { LedgerWriteButton, LedgerWriteForm, LedgerWriteInput, LedgerWriteSelect } from "./LedgerWriteControls";
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type FormEvent } from "react";
import { useI18n } from "@/i18n/I18nProvider";
import {
  civilDaysBetween,
  decimalRateToRationalStrings,
  defaultCurrencyScale,
  formatRationalRate,
  parseBalanceExpressionToMinor,
  parseStrictBigInt,
} from "@/i18n/format";
import type { CaiShenClient } from "@/ipc/client";
import type {
  AccountRowDto,
  CurrencyDto,
  ExpectedInflowStatus,
  InvestmentRowDto,
  InvestmentsViewDto,
  MinorUnitsString,
  PersonDto,
  QuoteDto,
  SignupBonusViewDto,
  ViewMode,
} from "@/ipc/types";
import { AccountNotesBox } from "./AccountNotesBox";
import { DateInputWithToday } from "./DateInputWithToday";
import { EmptyState } from "./EmptyState";
import { FooterAndSnapshot } from "./FooterAndSnapshot";
import { HideZeroToggleChip } from "./HideZeroToggleChip";
import {
  InvestmentsFilterBar,
  computeInvestmentPersonCounts,
  filterInvestmentAccounts,
  type InvestmentKindFilter,
} from "./InvestmentsFilterBar";
import { Last4CopyPill } from "./Last4CopyPill";
import { MaskedMoneyValue, MaskedValue } from "./MaskedValue";
import { InvestmentsCurrencyStrip } from "./InvestmentsCurrencyStrip";
import { InvestmentsKpiStrip, computeInvestmentsKpiMetrics } from "./InvestmentsKpiStrip";
import { useGlobalPersonFilter, useReportGlobalPersonCounts } from "@/hooks/useGlobalPersonFilter";
import { PersonFilterBar } from "./PersonFilterBar";
import { computeFilteredFooter } from "./RegisterGrid";
import { useConfirmDialog } from "./ConfirmDialog";
import { useToast } from "./ToastProvider";
import {
  isZeroMinorBalance,
  ownerAccentColor,
  parseOptionalInt,
} from "./formHelpers";
import { CollapsibleHeaderSection, HeaderSummaryAmount, ScreenHeader, useScreenChrome, withScreenChrome } from "./ScreenHeader";
import { SignupBonusPanel } from "./SignupBonusPanel";
import { StalenessBadge, localizeKind } from "./StalenessBadge";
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
import { TabBar } from "./TabBar";
import { InvestmentsSpreadsheet, ViewModeToggle } from "./spreadsheet";
import {
  closeInlineAccount,
  confirmInlineAccountUnchanged,
  reopenInlineAccount,
  saveInlineAccountBalance,
  saveInlineAccountLoginUrl,
} from "./spreadsheet/sheetActions";
import { buildAccountContextMenuEntries, copyPlainText, useContextMenu } from "./ContextMenu";
import { useScreenActions } from "./useScreenActions";

export type QuoteFreshnessTone = "fresh" | "aging" | "stale";

export interface QuoteFreshness {
  daysOld: number;
  tone: QuoteFreshnessTone;
}

const MAX_CURRENCY_SCALE = 18;
const QUOTE_FRESH_MAX_DAYS = 7;
const QUOTE_AGING_MAX_DAYS = 30;

/**
 * Classifies an FX quote's `as_of` civil date relative to `todayIso` using strict UTC
 * calendar days (clamping future dates cleanly to 0 -> "fresh"):
 * - 0..=7 days  -> "fresh"
 * - 8..=30 days -> "aging"
 * - > 30 days   -> "stale"
 */
export function classifyQuoteFreshness(
  asOfIso: string,
  todayIso: string,
): QuoteFreshness | null {
  const diff = civilDaysBetween(asOfIso, todayIso);
  if (diff === null) {
    return null;
  }
  const daysOld = Math.max(0, diff);
  if (daysOld <= QUOTE_FRESH_MAX_DAYS) {
    return { daysOld, tone: "fresh" };
  }
  if (daysOld <= QUOTE_AGING_MAX_DAYS) {
    return { daysOld, tone: "aging" };
  }
  return { daysOld, tone: "stale" };
}

/**
 * Returns the latest quote per `(base_code, quote_currency)` pair (highest `as_of`,
 * breaking ties by highest `id`), sorted deterministically by base then quote code.
 */
export function getLatestQuotesByPair(quotes: readonly QuoteDto[]): QuoteDto[] {
  const byPair = new Map<string, QuoteDto>();
  for (const q of quotes) {
    const key = `${q.base_code.trim().toUpperCase()}->${q.quote_currency.trim().toUpperCase()}`;
    const existing = byPair.get(key);
    if (
      !existing ||
      q.as_of > existing.as_of ||
      (q.as_of === existing.as_of && q.id > existing.id)
    ) {
      byPair.set(key, q);
    }
  }
  return Array.from(byPair.values()).sort((a, b) => {
    const baseCmp = a.base_code.localeCompare(b.base_code);
    return baseCmp !== 0 ? baseCmp : a.quote_currency.localeCompare(b.quote_currency);
  });
}

/**
 * Converts a base-currency minor-unit BigInt amount into quote-currency minor units
 * using an exact positive rational rate (`rateNum / rateDen`, where 1 base unit =
 * rateNum / rateDen quote units) and half-away-from-zero BigInt rounding (ZERO JS floats).
 */
export function convertMinorWithRationalRate(
  baseMinor: bigint,
  baseScale: number,
  quoteScale: number,
  rateNum: bigint,
  rateDen: bigint,
): bigint | null {
  if (
    !Number.isInteger(baseScale) ||
    !Number.isInteger(quoteScale) ||
    baseScale < 0 ||
    baseScale > MAX_CURRENCY_SCALE ||
    quoteScale < 0 ||
    quoteScale > MAX_CURRENCY_SCALE
  ) {
    return null;
  }
  if (rateNum <= 0n || rateDen <= 0n) {
    return null;
  }
  if (baseMinor === 0n) {
    return 0n;
  }
  let exactNum: bigint;
  let exactDen: bigint;
  if (quoteScale >= baseScale) {
    exactNum = baseMinor * rateNum * (10n ** BigInt(quoteScale - baseScale));
    exactDen = rateDen;
  } else {
    exactNum = baseMinor * rateNum;
    exactDen = rateDen * (10n ** BigInt(baseScale - quoteScale));
  }
  const negative = exactNum < 0n;
  const absNum = negative ? -exactNum : exactNum;
  let quotient = absNum / exactDen;
  const remainder = absNum % exactDen;
  if (remainder * 2n >= exactDen) {
    quotient += 1n;
  }
  return negative && quotient > 0n ? -quotient : quotient;
}

/**
 * Parses a decimal amount string and converts it with an exact rational rate
 * (`numerator / denominator`) using BigInt arithmetic only (ZERO JS floats).
 */
export function convertAmountWithRationalRate(params: {
  amountRaw: string;
  baseScale: number;
  quoteScale: number;
  numerator: string;
  denominator: string;
  uiLocale?: string;
}): { baseMinor: MinorUnitsString; quoteMinor: MinorUnitsString } | null {
  const { amountRaw, baseScale, quoteScale, numerator, denominator, uiLocale = "en-US" } = params;
  const parsed = parseBalanceExpressionToMinor(amountRaw, baseScale, uiLocale);
  if (!parsed.ok) {
    return null;
  }
  const rateNum = parseStrictBigInt(numerator);
  const rateDen = parseStrictBigInt(denominator);
  if (rateNum === null || rateDen === null || rateNum <= 0n || rateDen <= 0n) {
    return null;
  }
  const converted = convertMinorWithRationalRate(
    parsed.minor,
    baseScale,
    quoteScale,
    rateNum,
    rateDen,
  );
  if (converted === null) {
    return null;
  }
  return {
    baseMinor: parsed.minor.toString(),
    quoteMinor: converted.toString(),
  };
}

export interface InvestmentsQuotesScreenProps {
  client: CaiShenClient;
  view: InvestmentsViewDto;
  people?: readonly PersonDto[];
  currencies: CurrencyDto[];
  quotes: QuoteDto[];
  signupBonuses?: readonly SignupBonusViewDto[];
  statusFilter?: AccountStatusFilter;
  onStatusFilterChange?: (next: AccountStatusFilter) => void;
  viewMode?: ViewMode;
  onChangeViewMode?: (next: ViewMode) => void;
  maskAmounts?: boolean;
  readOnly?: boolean;
  enterAdvancesRow?: boolean;
  showZeroBalances?: boolean;
  onToggleShowZeroBalances?: (nextShowZero: boolean) => void;
  confirmBeforeDelete?: boolean;
  today: string;
  lockEpoch?: number;
  reportingCurrency: string;
  reportingScale: number;
  onDataUpdated: () => Promise<void>;
  onLockedError: () => void;
  onSelectRow: (row: AccountRowDto) => void;
}

interface InflowDraft {
  reason: string;
  tax_year: string;
  status: ExpectedInflowStatus;
  received_on: string;
}

function buildCounterpartyDrafts(
  rows: readonly InvestmentRowDto[],
  prev?: Record<number, string>,
): Record<number, string> {
  const next: Record<number, string> = {};
  for (const item of rows) {
    if (item.account.kind === "receivable") {
      next[item.account.id] =
        prev && item.account.id in prev
          ? (prev[item.account.id] ?? "")
          : (item.counterparty_name ?? "");
    }
  }
  return next;
}

function buildInflowDrafts(
  rows: readonly InvestmentRowDto[],
  prev?: Record<number, InflowDraft>,
): Record<number, InflowDraft> {
  const next: Record<number, InflowDraft> = {};
  for (const item of rows) {
    if (item.account.kind === "expected_inflow") {
      next[item.account.id] =
        prev && item.account.id in prev
          ? prev[item.account.id]!
          : {
              reason: item.inflow_reason ?? "",
              tax_year: item.inflow_tax_year != null ? String(item.inflow_tax_year) : "",
              status: item.inflow_status === "received" ? "received" : "open",
              received_on: item.inflow_received_on ?? "",
            };
    }
  }
  return next;
}

export const InvestmentsQuotesScreen = withScreenChrome(function InvestmentsQuotesScreen({
  client,
  view,
  people = [],
  currencies,
  quotes,
  signupBonuses = [],
  statusFilter,
  onStatusFilterChange,
  viewMode = "boxes",
  onChangeViewMode,
  maskAmounts = false,
  readOnly = false,
  enterAdvancesRow = true,
  showZeroBalances = true,
  onToggleShowZeroBalances,
  confirmBeforeDelete = true,
  today,
  lockEpoch = 0,
  reportingCurrency,
  reportingScale,
  onDataUpdated,
  onLockedError,
  onSelectRow,
}: InvestmentsQuotesScreenProps) {
  const { locale, t, formatMoney, formatDate, formatError } = useI18n();
  const { onAddAccount } = useScreenChrome();
  const { confirm } = useConfirmDialog();
  const { pushToast, getToastEpoch } = useToast();
  const { openContextMenu } = useContextMenu();
  const [tab, setTab] = useState<"accounts" | "quotes">("accounts");
  const [localStatusFilter, setLocalStatusFilter] = useState<AccountStatusFilter>("open");
  const effectiveStatusFilter = statusFilter ?? localStatusFilter;
  const handleStatusFilterChange = onStatusFilterChange ?? setLocalStatusFilter;

  const [banner, setBanner] = useState<BannerMessage | null>(null);
  const { handleError, openExternalUrl: handleOpenLogin } = useScreenActions({
    client,
    onLockedError,
    onBanner: setBanner,
    onConflict: onDataUpdated,
  });
  const [counterpartyDrafts, setCounterpartyDrafts] = useState<Record<number, string>>(() =>
    buildCounterpartyDrafts(view.rows),
  );
  const [inflowDrafts, setInflowDrafts] = useState<Record<number, InflowDraft>>(() =>
    buildInflowDrafts(view.rows),
  );
  const [busyAccountId, setBusyAccountId] = useState<number | null>(null);
  const prevRowsRef = useRef(view.rows);

  // Currency form state
  const [currencyCode, setCurrencyCode] = useState("");
  const [currencyScale, setCurrencyScale] = useState("2");
  const [currencyBusy, setCurrencyBusy] = useState(false);

  // Quote form state
  const [quoteBase, setQuoteBase] = useState("");
  const [quoteCurrency, setQuoteCurrency] = useState(reportingCurrency || "USD");
  const [quoteRate, setQuoteRate] = useState("");
  const [quoteAsOf, setQuoteAsOf] = useState(today);
  const [quoteBusy, setQuoteBusy] = useState(false);

  const quoteRateInputRef = useRef<HTMLInputElement | null>(null);
  const pendingQuoteRateFocusRef = useRef(false);
  const [quoteFocusSeq, setQuoteFocusSeq] = useState(0);

  // Quick converter state
  const [converterAmount, setConverterAmount] = useState("1000");
  const [converterPairKey, setConverterPairKey] = useState("");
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

  // Person and account-kind filter state (resets synchronously on lockEpoch change)
  const activePeople = useMemo(() => people.filter((p) => !p.archived), [people]);
  const [invFilterState, setInvFilterState] = useState<{
    epoch: number;
    personId: number | null;
    kindFilter: InvestmentKindFilter;
  }>({
    epoch: lockEpoch,
    personId: null,
    kindFilter: "all",
  });
  const globalPersonFilter = useGlobalPersonFilter();
  const setGlobalPersonId = globalPersonFilter?.setSelectedPersonId;
  const rawSelectedPersonId: number | null =
    globalPersonFilter ? globalPersonFilter.selectedPersonId :
    invFilterState.epoch === lockEpoch ? invFilterState.personId : null;
  const selectedPersonId: number | null =
    rawSelectedPersonId !== null && activePeople.some((p) => p.id === rawSelectedPersonId)
      ? rawSelectedPersonId
      : null;
  const kindFilter: InvestmentKindFilter =
    invFilterState.epoch === lockEpoch ? invFilterState.kindFilter : "all";
  const hasActiveKindFilter = kindFilter !== "all";
  const hasActiveFilters = selectedPersonId !== null || hasActiveKindFilter;
  const selectedPersonName = useMemo(
    () => activePeople.find((p) => p.id === selectedPersonId)?.preferred_name ?? "",
    [activePeople, selectedPersonId],
  );

  const handleSelectPerson = useCallback(
    (nextPersonId: number | null) => {
      if (setGlobalPersonId) {
        setGlobalPersonId(nextPersonId);
        return;
      }
      setInvFilterState((prev) => ({
        epoch: lockEpoch,
        personId: nextPersonId,
        kindFilter: prev.epoch === lockEpoch ? prev.kindFilter : "all",
      }));
    },
    [lockEpoch, setGlobalPersonId],
  );
  const handleKindFilterChange = useCallback(
    (nextKind: InvestmentKindFilter) => {
      setInvFilterState((prev) => ({
        epoch: lockEpoch,
        personId: prev.epoch === lockEpoch ? prev.personId : null,
        kindFilter: nextKind,
      }));
    },
    [lockEpoch],
  );
  const handleClearKindFilter = useCallback(() => {
    setInvFilterState((prev) => ({
      epoch: lockEpoch,
      personId: prev.epoch === lockEpoch ? prev.personId : null,
      kindFilter: "all",
    }));
  }, [lockEpoch]);
  const handleClearAllFilters = useCallback(() => {
    setGlobalPersonId?.(null);
    setInvFilterState({ epoch: lockEpoch, personId: null, kindFilter: "all" });
  }, [lockEpoch, setGlobalPersonId]);

  useEffect(() => {
    if (prevLockEpochRef.current === lockEpoch) {
      return;
    }
    prevLockEpochRef.current = lockEpoch;
    pendingQuoteRateFocusRef.current = false;
    setInvFilterState({ epoch: lockEpoch, personId: null, kindFilter: "all" });
    setConverterAmount("1000");
    setConverterPairKey("");
    setQuoteBase("");
    setQuoteRate("");
    setCurrencyCode("");
  }, [lockEpoch]);

  useEffect(() => {
    if (tab === "quotes" && pendingQuoteRateFocusRef.current) {
      pendingQuoteRateFocusRef.current = false;
      quoteRateInputRef.current?.focus();
    }
  }, [tab, lockEpoch, quoteFocusSeq]);

  const currencyScaleMap = useMemo(() => {
    const map = new Map<string, number>();
    for (const c of currencies) {
      map.set(c.code.trim().toUpperCase(), c.scale);
    }
    return map;
  }, [currencies]);

  const latestQuotesByPair = useMemo(() => getLatestQuotesByPair(quotes), [quotes]);

  const staleLatestCount = useMemo(() => {
    let count = 0;
    for (const q of latestQuotesByPair) {
      if (classifyQuoteFreshness(q.as_of, today)?.tone === "stale") {
        count += 1;
      }
    }
    return count;
  }, [latestQuotesByPair, today]);

  const selectedConverterQuote = useMemo(() => {
    if (latestQuotesByPair.length === 0) {
      return null;
    }
    if (converterPairKey) {
      const found = latestQuotesByPair.find(
        (q) => `${q.base_code.trim().toUpperCase()}->${q.quote_currency.trim().toUpperCase()}` === converterPairKey,
      );
      if (found) {
        return found;
      }
    }
    return latestQuotesByPair[0] ?? null;
  }, [latestQuotesByPair, converterPairKey]);

  const converterResultFormatted = useMemo(() => {
    if (!selectedConverterQuote) {
      return null;
    }
    const baseCode = selectedConverterQuote.base_code.trim().toUpperCase();
    const quoteCode = selectedConverterQuote.quote_currency.trim().toUpperCase();
    const baseScale = currencyScaleMap.get(baseCode) ?? defaultCurrencyScale(baseCode);
    const quoteScale = currencyScaleMap.get(quoteCode) ?? defaultCurrencyScale(quoteCode);
    const converted = convertAmountWithRationalRate({
      amountRaw: converterAmount,
      baseScale,
      quoteScale,
      numerator: selectedConverterQuote.numerator,
      denominator: selectedConverterQuote.denominator,
      uiLocale: locale,
    });
    if (!converted) {
      return null;
    }
    return formatMoney(converted.quoteMinor, quoteCode, quoteScale);
  }, [selectedConverterQuote, currencyScaleMap, converterAmount, locale, formatMoney]);

  const addQuotePreview = useMemo(() => {
    const base = quoteBase.trim().toUpperCase();
    const quote = quoteCurrency.trim().toUpperCase();
    if (!base || !quote) {
      return null;
    }
    const rational = decimalRateToRationalStrings(quoteRate);
    if (!rational) {
      return null;
    }
    const baseScale = currencyScaleMap.get(base) ?? defaultCurrencyScale(base);
    const quoteScale = currencyScaleMap.get(quote) ?? defaultCurrencyScale(quote);
    const converted = convertAmountWithRationalRate({
      amountRaw: "1000",
      baseScale,
      quoteScale,
      numerator: rational.numerator,
      denominator: rational.denominator,
      uiLocale: locale,
    });
    if (!converted) {
      return null;
    }
    return {
      baseAmount: formatMoney(converted.baseMinor, base, baseScale),
      quoteAmount: formatMoney(converted.quoteMinor, quote, quoteScale),
    };
  }, [quoteBase, quoteCurrency, quoteRate, currencyScaleMap, locale, formatMoney]);

  useEffect(() => {
    setQuoteAsOf((prev) => prev || today);
  }, [today]);

  useEffect(() => {
    setQuoteCurrency(reportingCurrency || "USD");
  }, [reportingCurrency]);

  useEffect(() => {
    if (prevRowsRef.current === view.rows) {
      return;
    }
    prevRowsRef.current = view.rows;
    setCounterpartyDrafts((prev) => buildCounterpartyDrafts(view.rows, prev));
    setInflowDrafts((prev) => buildInflowDrafts(view.rows, prev));
  }, [view.rows]);

  const handleSaveCounterparty = async (row: InvestmentRowDto) => {
    const counterparty = (counterpartyDrafts[row.account.id] ?? "").trim();
    setBusyAccountId(row.account.id);
    setBanner(null);
    try {
      await client.setReceivableDetail({
        account_id: row.account.id,
        counterparty_name: counterparty,
      });
      setBanner({
        kind: "success",
        text: t("inv-counterparty-saved", { name: row.account.name }),
      });
      await onDataUpdated();
    } catch (err) {
      handleError(err);
    } finally {
      setBusyAccountId(null);
    }
  };

  const handleSaveInflow = async (row: InvestmentRowDto) => {
    const draft = inflowDrafts[row.account.id] ?? {
      reason: row.inflow_reason ?? "",
      tax_year: row.inflow_tax_year != null ? String(row.inflow_tax_year) : "",
      status: row.inflow_status === "received" ? "received" : "open",
      received_on: row.inflow_received_on ?? "",
    };
    const parsedTaxYear = parseOptionalInt(draft.tax_year, 1900, 9999);
    if (parsedTaxYear === "INVALID") {
      setBanner({ kind: "error", text: formatError("invalid_constraint") });
      return;
    }
    setBusyAccountId(row.account.id);
    setBanner(null);
    try {
      await client.setExpectedInflowDetail({
        account_id: row.account.id,
        reason: draft.reason.trim() || null,
        tax_year: parsedTaxYear,
        status: draft.status,
        received_on: draft.received_on.trim() || null,
      });
      setBanner({
        kind: "success",
        text: t("inv-inflow-saved", { name: row.account.name }),
      });
      setInflowDrafts((prev) => {
        const next = { ...prev };
        delete next[row.account.id];
        return next;
      });
      await onDataUpdated();
    } catch (err) {
      handleError(err);
    } finally {
      setBusyAccountId(null);
    }
  };

  const handleUpsertCurrency = async (e: FormEvent) => {
    e.preventDefault();
    const code = currencyCode.trim().toUpperCase();
    const scaleNum = parseOptionalInt(currencyScale, 0, 18);
    if (!code || scaleNum === null || scaleNum === "INVALID") {
      setBanner({ kind: "error", text: formatError("invalid_constraint") });
      return;
    }
    setCurrencyBusy(true);
    setBanner(null);
    try {
      const saved = await client.upsertCurrency({ code, scale: scaleNum });
      setCurrencyCode("");
      setCurrencyScale("2");
      setBanner({
        kind: "success",
        text: t("inv-currency-saved", { code: saved.code, scale: saved.scale }),
      });
      await onDataUpdated();
    } catch (err) {
      handleError(err);
    } finally {
      setCurrencyBusy(false);
    }
  };

  const handleOpenMissingQuote = (accountCurrency: string) => {
    if (readOnly) return;
    const nextBase = accountCurrency.trim().toUpperCase();
    const nextQuote = (reportingCurrency || "USD").trim().toUpperCase();
    const base = quoteBase.trim().toUpperCase();
    const quote = quoteCurrency.trim().toUpperCase();
    const dirty = quoteRate.trim().length > 0 ||
      (base.length > 0 && base !== nextBase) ||
      (quote.length > 0 && quote !== nextQuote);
    if (!dirty) {
      setQuoteBase(nextBase);
      setQuoteCurrency(nextQuote);
      if (!quoteAsOf) setQuoteAsOf(today);
    }
    pendingQuoteRateFocusRef.current = true;
    setQuoteFocusSeq((seq) => seq + 1);
    setTab("quotes");
  };

  const handleAddQuote = async (e: FormEvent) => {
    e.preventDefault();
    if (readOnly) return;
    const base = quoteBase.trim().toUpperCase();
    const quote = quoteCurrency.trim().toUpperCase();
    const rational = decimalRateToRationalStrings(quoteRate);
    if (!rational) {
      setBanner({ kind: "error", text: t("inv-quote-rate-invalid") });
      return;
    }
    if (!base || !quote || !quoteAsOf.trim()) {
      setBanner({ kind: "error", text: formatError("invalid_constraint") });
      return;
    }
    setQuoteBusy(true);
    setBanner(null);
    try {
      const added = await client.addQuote({
        base_code: base,
        quote_currency: quote,
        numerator: rational.numerator,
        denominator: rational.denominator,
        as_of: quoteAsOf.trim(),
      });
      setQuoteRate("");
      setBanner({
        kind: "success",
        text: t("inv-quote-added", {
          base: added.base_code,
          quote: added.quote_currency,
          rate: formatRationalRate(added.numerator, added.denominator),
          date: formatDate(added.as_of),
        }),
      });
      await onDataUpdated();
    } catch (err) {
      handleError(err);
    } finally {
      setQuoteBusy(false);
    }
  };

  const handleDeleteQuote = async (quoteId: number) => {
    if (deleteBusyRef.current) return;
    const startEpoch = lockEpochRef.current;
    deleteBusyRef.current = true;
    try {
      const target = quotes.find((q) => q.id === quoteId);
      if (
        !(await confirm({
          message: target
            ? t("confirm-delete-named-prompt", { name: `${target.base_code}/${target.quote_currency}` })
            : t("confirm-delete-prompt"),
          confirmBeforeDelete,
        }))
      ) {
        return;
      }
      if (!mountedRef.current || lockEpochRef.current !== startEpoch) return;
      setBanner(null);
      await client.deleteQuote(quoteId);
      if (!mountedRef.current || lockEpochRef.current !== startEpoch) return;
      pushToast({ kind: "success", text: t("inv-quote-deleted") });
      await onDataUpdated();
    } catch (err) {
      if (mountedRef.current && lockEpochRef.current === startEpoch) handleError(err);
    } finally {
      if (lockEpochRef.current === startEpoch) {
        deleteBusyRef.current = false;
      }
    }
  };

  const statusCounts = useMemo(
    () =>
      computeStatusCounts(
        view.rows.filter((item) => showZeroBalances || !isZeroMinorBalance(item.account.balance_minor)),
        (item) => isClosedOnDate(item.account.closed_on, today),
        effectiveStatusFilter,
        filterNeedsClosedRows(effectiveStatusFilter),
      ),
    [view.rows, effectiveStatusFilter, showZeroBalances, today],
  );

  const rowsBeforePersonFilter = useMemo(
    () =>
      view.rows.filter(
        (item) =>
          matchesStatusFilter(isClosedOnDate(item.account.closed_on, today), effectiveStatusFilter) &&
          (showZeroBalances || !isZeroMinorBalance(item.account.balance_minor)),
      ),
    [view.rows, effectiveStatusFilter, showZeroBalances, today],
  );
  const countsByPerson = useMemo(
    () => computeInvestmentPersonCounts(rowsBeforePersonFilter),
    [rowsBeforePersonFilter],
  );
  const rowsAfterPersonFilter = useMemo(
    () => filterInvestmentAccounts(rowsBeforePersonFilter, selectedPersonId, "all"),
    [rowsBeforePersonFilter, selectedPersonId],
  );
  const displayedRows = useMemo(
    () => filterInvestmentAccounts(rowsBeforePersonFilter, selectedPersonId, kindFilter),
    [kindFilter, rowsBeforePersonFilter, selectedPersonId],
  );
  const hiddenZeroCount = useMemo(() => {
    if (showZeroBalances) {
      return 0;
    }
    let count = 0;
    for (const item of view.rows) {
      if (
        matchesStatusFilter(isClosedOnDate(item.account.closed_on, today), effectiveStatusFilter) &&
        (selectedPersonId === null || item.account.owner_ids.includes(selectedPersonId)) &&
        isZeroMinorBalance(item.account.balance_minor)
      ) {
        count += 1;
      }
    }
    return count;
  }, [effectiveStatusFilter, selectedPersonId, showZeroBalances, today, view.rows]);
  const accountRows = useMemo(() => displayedRows.map((r) => r.account), [displayedRows]);
  const effectiveFooter = useMemo(
    () =>
      effectiveStatusFilter === "closed" ||
      !showZeroBalances ||
      selectedPersonId !== null ||
      hasActiveKindFilter
        ? computeFilteredFooter(
            accountRows,
            view.footer,
            selectedPersonId,
            reportingCurrency,
            today,
          )
        : view.footer,
    [
      accountRows,
      effectiveStatusFilter,
      hasActiveKindFilter,
      reportingCurrency,
      selectedPersonId,
      showZeroBalances,
      today,
      view.footer,
    ],
  );

  useReportGlobalPersonCounts(tab === "accounts" ? rowsBeforePersonFilter.length : undefined,
    tab === "accounts" ? countsByPerson : undefined);

  return (
    <section className="screen-shell screen-shell--fixed" data-testid="investments-screen">
      <ScreenHeader
        collapsible
        compactSummary={
          <>
            <span className="tag-badge">{t("register-row-count", { count: tab === "accounts" ? displayedRows.length : quotes.length })}</span>
            {tab === "accounts" && selectedPersonId !== null && <span className="tag-badge">{activePeople.find((person) => person.id === selectedPersonId)?.preferred_name}</span>}
            {tab === "accounts" && (
              <HeaderSummaryAmount
                label={t("inv-kpi-total")}
                getMinor={() => computeInvestmentsKpiMetrics(displayedRows, reportingCurrency, reportingScale).totalInvestedMinor}
                currency={reportingCurrency}
                scale={reportingScale}
                maskAmounts={maskAmounts}
              />
            )}
          </>
        }
        title={t("inv-title")}
        subtitle={t("inv-subtitle")}
        actions={
          <div className="row-wrap">
            <TabBar
              ariaLabel={t("inv-title")}
              activeTab={tab}
              tabs={[
                {
                  id: "accounts" as const,
                  label: t("inv-tab-accounts"),
                  count: displayedRows.length,
                  testId: "inv-tab-accounts",
                },
                {
                  id: "quotes" as const,
                  label: t("inv-tab-quotes"),
                  count: quotes.length,
                  testId: "inv-tab-quotes",
                },
              ]}
              onSelect={setTab}
            />
            {tab === "accounts" && onChangeViewMode && (
              <ViewModeToggle
                mode={viewMode}
                onChange={onChangeViewMode}
                testId="investments-view-mode"
              />
            )}
          </div>
        }
      />

      <StatusBanner banner={banner} onDismiss={() => setBanner(null)} testId="inv-banner" />

      {tab === "accounts" ? (
        <>
          <CollapsibleHeaderSection>
            <div className="screen-filter-bar">
              <StatusFilterBar
                value={effectiveStatusFilter}
                onChange={handleStatusFilterChange}
                counts={statusCounts}
                testId="investments-status-filter"
              />
              {onToggleShowZeroBalances && (
                <HideZeroToggleChip
                  showZeroBalances={showZeroBalances}
                  onToggle={onToggleShowZeroBalances}
                  hiddenZeroCount={hiddenZeroCount}
                  testId="investments-hide-zero-chip"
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
                  testId="investments-person-filter"
                  totalCount={rowsBeforePersonFilter.length}
                  countsByPersonId={countsByPerson}
                  onSelectPerson={handleSelectPerson}
                />
              )}
              <span className="tag-badge" data-testid="inv-row-count">
                {t("register-row-count", { count: displayedRows.length })}
              </span>
            </div>

            <InvestmentsFilterBar
              rows={rowsAfterPersonFilter}
              filteredCount={displayedRows.length}
              kindFilter={kindFilter}
              onKindFilterChange={handleKindFilterChange}
              onClearFilters={handleClearKindFilter}
            />

            <InvestmentsKpiStrip
              rows={displayedRows}
              reportingCurrency={reportingCurrency}
              reportingScale={reportingScale}
              maskAmounts={maskAmounts}
            />

            <InvestmentsCurrencyStrip
              rows={displayedRows}
              reportingCurrency={reportingCurrency}
              reportingScale={reportingScale}
              today={today}
              maskAmounts={maskAmounts}
              lockEpoch={lockEpoch}
            />
          </CollapsibleHeaderSection>

          {hasActiveFilters &&
          displayedRows.length === 0 &&
          rowsBeforePersonFilter.length > 0 ? (
            <EmptyState
              variant="filtered"
              testId="inv-filter-empty"
              message={
                selectedPersonId !== null && !hasActiveKindFilter
                  ? t("inv-filter-no-person-matches", { person: selectedPersonName })
                  : t("inv-filter-empty")
              }
              actionLabel={t("inv-filter-clear")}
              onAction={handleClearAllFilters}
              actionTestId="inv-filter-empty-clear"
            />
          ) : viewMode === "spreadsheet" ? (
            <div className="nw-scroll" data-testid="investments-spreadsheet-wrap">
              <InvestmentsSpreadsheet
                onOpenLogin={handleOpenLogin}
                onUpdateLoginUrl={(row, nextUrl) =>
                  saveInlineAccountLoginUrl({ client, onDataUpdated, onLockedError }, row, nextUrl)
                }
                client={client}
                rows={displayedRows}
                emptyMessage={view.rows.length === 0 ? t("inv-empty") : undefined}
                today={today}
                reportingCurrency={reportingCurrency}
                reportingScale={reportingScale}
                maskAmounts={maskAmounts}
                lockEpoch={lockEpoch}
                enterAdvancesRow={enterAdvancesRow}
                showZeroBalances={showZeroBalances}
                onDataUpdated={onDataUpdated}
                onLockedError={onLockedError}
                onBanner={setBanner}
                onSelectRow={onSelectRow}
              />
            </div>
          ) : (
            <section
              className="nw-scroll"
              aria-label={t("inv-title")}
              data-testid="investments-list"
            >
          {displayedRows.length === 0 ? (
            <EmptyState
              variant={effectiveStatusFilter === "closed" ? "filtered" : "default"}
              message={
                effectiveStatusFilter === "closed"
                  ? t("status-filter-empty-closed")
                  : t("inv-empty")
              }
              actionLabel={
                effectiveStatusFilter === "closed"
                  ? t("sub-filter-show-all")
                  : !readOnly && onAddAccount
                    ? t("nav-add-account")
                    : undefined
              }
              onAction={
                effectiveStatusFilter === "closed"
                  ? () => handleStatusFilterChange("all")
                  : !readOnly
                    ? onAddAccount
                    : undefined
              }
            />
          ) : (
            displayedRows.map((item) => {
              const acct = item.account;
              const isClosed = isClosedOnDate(acct.closed_on, today);
              const scale = acct.currency_scale ?? defaultCurrencyScale(acct.currency);
              const accentColor = ownerAccentColor(acct.is_joint, acct.primary_owner_color);
              const cardStyle = { "--row-owner-accent": accentColor } as CSSProperties;
              const isBusy = busyAccountId === acct.id;
              const inflowDraft = inflowDrafts[acct.id];

              return (
                <article
                  key={acct.id}
                  className={isClosed ? "inv-card inv-card--closed" : "inv-card"}
                  style={cardStyle}
                  data-testid={`inv-row-${acct.id}`}
                  onContextMenu={(e) => {
                    const ctx = {
                      client,
                      today,
                      onDataUpdated,
                      onLockedError,
                      onBanner: setBanner,
                      pushToast,
                      getToastEpoch,
                      t,
                      formatError,
                    };
                    openContextMenu(
                      e,
                      buildAccountContextMenuEntries({
                        account: acct,
                        today,
                        maskAmounts,
                        formatMoney,
                        t,
                        onConfirmUnchanged: () => confirmInlineAccountUnchanged(ctx, acct),
                        onClearBalance: () => saveInlineAccountBalance(ctx, acct, null),
                        onOpenDetails: () => onSelectRow(acct),
                        onOpenLogin: handleOpenLogin,
                        onCloseAccount: () => closeInlineAccount(ctx, acct),
                        onReopenAccount: () => reopenInlineAccount(ctx, acct),
                      }),
                    );
                  }}
                >
                  <div className="inv-card-header">
                    <div className="review-card-title-row">
                      {!acct.is_joint && acct.primary_owner_color && (
                        <span
                          className="owner-dot"
                          style={{ background: acct.primary_owner_color }}
                          aria-hidden="true"
                        />
                      )}
                      <strong>{acct.name}</strong>
                      <Last4CopyPill
                        last4={acct.last4}
                        fullNumber={acct.account_number}
                        privacyMode={maskAmounts}
                        accountName={acct.name}
                        lockEpoch={lockEpoch}
                      />
                      <span className="tag-badge">{localizeKind(acct.kind, t)}</span>
                      {isClosed && (
                        <ClosedBadge
                          closedOn={acct.closed_on}
                          testId={`inv-closed-badge-${acct.id}`}
                        />
                      )}
                      <StalenessBadge staleness={acct.staleness} />
                      {acct.is_joint && (
                        <span className="tag-badge tag-badge--joint">{t("badge-joint")}</span>
                      )}
                      {item.missing_quote && (readOnly ? (
                        <span
                          className="status-badge status-badge--aging"
                          data-testid={`inv-missing-quote-${acct.id}`}
                        >
                          {t("inv-missing-quote")}
                        </span>
                      ) : (
                        <button
                          type="button"
                          className="status-badge status-badge--aging"
                          data-testid={`inv-missing-quote-${acct.id}`}
                          title={t("inv-quote-add")}
                          onClick={() => handleOpenMissingQuote(acct.currency)}
                        >
                          {t("inv-missing-quote")}
                        </button>
                      ))}
                      {acct.kind === "expected_inflow" && (
                        <span
                          className={`status-badge ${
                            item.inflow_status === "received"
                              ? "status-badge--unknown"
                              : "status-badge--fresh"
                          }`}
                          data-testid={`inv-inflow-badge-${acct.id}`}
                        >
                          {item.inflow_status === "received"
                            ? t("inv-inflow-status-received")
                            : t("inv-inflow-status-open")}
                        </span>
                      )}
                    </div>

                    <div className="btn-row">
                      {acct.login_url && (
                        <button
                          type="button"
                          className="btn-sm btn-subtle"
                          onClick={() => void handleOpenLogin(acct.login_url!)}
                        >
                          {t("register-open-login")}
                        </button>
                      )}
                      <button
                        type="button"
                        className="btn-sm btn-subtle"
                        onClick={() => onSelectRow(acct)}
                      >
                        {t("register-inspect-row")}
                      </button>
                    </div>
                  </div>

                  <div className="inv-amounts-row">
                    <div className="metric-item" data-testid={`inv-native-${acct.id}`}>
                      <span className="metric-label">
                        {t("inv-col-native-balance")} ({acct.currency})
                      </span>
                      <MaskedMoneyValue
                        valueMinor={acct.balance_minor}
                        currency={acct.currency}
                        scale={scale}
                        maskAmounts={maskAmounts}
                        className="mono-num text-strong"
                      />
                    </div>

                    <div className="metric-item" data-testid={`inv-converted-${acct.id}`}>
                      <span className="metric-label">
                        {t("inv-col-converted-balance", { currency: reportingCurrency })}
                      </span>
                      {item.missing_quote ? (
                        <span className="mono-num text-strong">{t("balance-unknown-dash")}</span>
                      ) : (
                        <MaskedMoneyValue
                          valueMinor={acct.converted_balance_minor}
                          currency={reportingCurrency}
                          scale={reportingScale}
                          maskAmounts={maskAmounts}
                          className="mono-num text-strong"
                        />
                      )}
                    </div>

                    <div className="metric-item">
                      <span className="metric-label">{t("col-owners")}</span>
                      <span>{acct.owner_names.join(", ")}</span>
                    </div>

                    <div className="metric-item">
                      <span className="metric-label">{t("col-last-checked")}</span>
                      <span className="mono-num">{formatDate(acct.last_checked)}</span>
                    </div>
                  </div>

                  {/* Receivable Counterparty Editor */}
                  {acct.kind === "receivable" && (
                    <div className="inv-detail-editor">
                      <label className="field" style={{ flex: 1 }}>
                        <span className="field-label">{t("inv-counterparty-label")}</span>
                        <LedgerWriteInput
                          type="text"
                          aria-label={`${acct.name} ${t("inv-counterparty-label")}`}
                          placeholder={t("inv-counterparty-placeholder")}
                          value={counterpartyDrafts[acct.id] ?? ""}
                          disabled={isBusy}
                          onChange={(e) =>
                            setCounterpartyDrafts((prev) => ({
                              ...prev,
                              [acct.id]: e.target.value,
                            }))
                          }
                        />
                      </label>
                      <LedgerWriteButton
                        type="button"
                        className="btn-primary btn-sm"
                        disabled={isBusy}
                        onClick={() => void handleSaveCounterparty(item)}
                      >
                        {t("inv-counterparty-save")}
                      </LedgerWriteButton>
                    </div>
                  )}

                  {/* Expected Inflow Status & Metadata Editor */}
                  {acct.kind === "expected_inflow" && inflowDraft && (
                    <div className="inv-detail-editor">
                      <label className="field">
                        <span className="field-label">{t("inv-inflow-status")}</span>
                        <LedgerWriteSelect
                          aria-label={`${acct.name} ${t("inv-inflow-status")}`}
                          value={inflowDraft.status}
                          disabled={isBusy}
                          onChange={(e) =>
                            setInflowDrafts((prev) => ({
                              ...prev,
                              [acct.id]: {
                                ...inflowDraft,
                                status: e.target.value as ExpectedInflowStatus,
                              },
                            }))
                          }
                        >
                          <option value="open">{t("inv-inflow-status-open")}</option>
                          <option value="received">{t("inv-inflow-status-received")}</option>
                        </LedgerWriteSelect>
                      </label>

                      <label className="field" style={{ flex: 1 }}>
                        <span className="field-label">{t("inv-inflow-reason")}</span>
                        <LedgerWriteInput
                          type="text"
                          aria-label={`${acct.name} ${t("inv-inflow-reason")}`}
                          value={inflowDraft.reason}
                          disabled={isBusy}
                          onChange={(e) =>
                            setInflowDrafts((prev) => ({
                              ...prev,
                              [acct.id]: { ...inflowDraft, reason: e.target.value },
                            }))
                          }
                        />
                      </label>

                      <label className="field" style={{ width: "92px" }}>
                        <span className="field-label">{t("inv-inflow-tax-year")}</span>
                        <LedgerWriteInput
                          type="number"
                          aria-label={`${acct.name} ${t("inv-inflow-tax-year")}`}
                          value={inflowDraft.tax_year}
                          disabled={isBusy}
                          onChange={(e) =>
                            setInflowDrafts((prev) => ({
                              ...prev,
                              [acct.id]: { ...inflowDraft, tax_year: e.target.value },
                            }))
                          }
                        />
                      </label>

                      <div className="field">
                        <label className="field-label" htmlFor={`inv-inflow-rec-${acct.id}`}>{t("inv-inflow-received-on")}</label>
                        <DateInputWithToday
                          id={`inv-inflow-rec-${acct.id}`}
                          today={today}
                          ariaLabel={`${acct.name} ${t("inv-inflow-received-on")}`}
                          value={inflowDraft.received_on}
                          disabled={readOnly || isBusy}
                          onChange={(next) =>
                            setInflowDrafts((prev) => ({
                              ...prev,
                              [acct.id]: { ...inflowDraft, received_on: next },
                            }))
                          }
                        />
                      </div>

                      <LedgerWriteButton
                        type="button"
                        className="btn-primary btn-sm"
                        disabled={isBusy}
                        onClick={() => void handleSaveInflow(item)}
                      >
                        {t("inv-inflow-save")}
                      </LedgerWriteButton>
                    </div>
                  )}

                  <AccountNotesBox
                    collapsible
                    summaryTestId={`inv-notes-snippet-${acct.id}`}
                    client={client}
                    account={acct}
                    lockEpoch={lockEpoch}
                    onDataUpdated={onDataUpdated}
                    onLockedError={onLockedError}
                    onBanner={setBanner}
                  />

                  <SignupBonusPanel
                    maskAmounts={maskAmounts}
                    client={client}
                    account={acct}
                    bonuses={signupBonuses}
                    today={today}
                    lockEpoch={lockEpoch}
                    onDataUpdated={onDataUpdated}
                    onLockedError={onLockedError}
                    onBanner={setBanner}
                  />
                </article>
              );
            })
          )}
        </section>
          )}
        </>
      ) : (
        <div className="nw-scroll">
          {/* Currencies & Manual Quotes Panel */}
          <section className="quotes-panel" aria-label={t("inv-quotes-title")} data-testid="quotes-panel">
          <div className="field-hint">{t("inv-fx-checking-note")}</div>

          {/* Currencies / Units */}
          <section className="secret-box">
            <strong>{t("inv-currencies-title")}</strong>
            <div className="chip-group" data-testid="currency-list">
              {currencies.map((cur) => (
                <span key={cur.code} className="tag-badge mono-num">
                  {cur.code} (10^{cur.scale})
                </span>
              ))}
            </div>
            <LedgerWriteForm
              className="quotes-form-inline"
              onSubmit={(e) => void handleUpsertCurrency(e)}
            >
              <input
                type="text"
                aria-label={t("inv-currency-code")}
                placeholder={t("inv-currency-code")}
                value={currencyCode}
                onChange={(e) => setCurrencyCode(e.target.value)}
                style={{ width: "120px" }}
              />
              <input
                type="number"
                min={0}
                max={18}
                aria-label={t("inv-currency-scale")}
                value={currencyScale}
                onChange={(e) => setCurrencyScale(e.target.value)}
                style={{ width: "74px" }}
              />
              <button
                type="submit"
                className="btn-primary btn-sm"
                disabled={currencyBusy || !currencyCode.trim()}
              >
                {t("inv-currency-save")}
              </button>
            </LedgerWriteForm>
          </section>

          {/* Quick FX Converter */}
          {latestQuotesByPair.length > 0 && selectedConverterQuote && (
            <section
              className="quotes-converter-card"
              aria-label={t("quotes-converter-title")}
              data-testid="quotes-converter"
            >
              <strong>{t("quotes-converter-title")}</strong>
              <div className="quotes-converter-row">
                <label className="field">
                  <span className="field-label">{t("quotes-converter-amount")}</span>
                  <input
                    type="text"
                    className="mono-num"
                    aria-label={t("quotes-converter-amount")}
                    data-testid="quotes-converter-amount"
                    value={converterAmount}
                    onChange={(e) => setConverterAmount(e.target.value)}
                  />
                </label>

                <label className="field">
                  <span className="field-label">{t("quotes-converter-pair")}</span>
                  <select
                    aria-label={t("quotes-converter-pair")}
                    data-testid="quotes-converter-pair"
                    value={`${selectedConverterQuote.base_code.trim().toUpperCase()}->${selectedConverterQuote.quote_currency.trim().toUpperCase()}`}
                    onChange={(e) => setConverterPairKey(e.target.value)}
                  >
                    {latestQuotesByPair.map((q) => {
                      const pairVal = `${q.base_code.trim().toUpperCase()}->${q.quote_currency.trim().toUpperCase()}`;
                      return (
                        <option key={pairVal} value={pairVal}>
                          {q.base_code} → {q.quote_currency} ({formatRationalRate(q.numerator, q.denominator)})
                        </option>
                      );
                    })}
                  </select>
                </label>

                <div className="field">
                  <span className="field-label">{t("quotes-converter-result")}</span>
                  <div
                    className="quotes-converter-result mono-num"
                    data-testid="quotes-converter-result"
                  >
                    {converterResultFormatted !== null ? (
                      <MaskedValue value={converterResultFormatted} masked={maskAmounts} />
                    ) : (
                      t("balance-unknown-dash")
                    )}
                  </div>
                </div>
              </div>
            </section>
          )}

          {/* Manual Quotes */}
          <section className="secret-box">
            <div className="quotes-section-header">
              <div>
                <strong>{t("inv-quotes-title")}</strong>
                <div className="field-hint">{t("inv-quotes-subtitle")}</div>
              </div>
              {staleLatestCount > 0 && (
                <span
                  className="status-badge badge--stale"
                  data-testid="quotes-stale-summary"
                >
                  {t("quotes-stale-summary", { count: staleLatestCount })}
                </span>
              )}
            </div>

            <LedgerWriteForm className="form-grid" onSubmit={(e) => void handleAddQuote(e)}>
              <div className="form-grid-2">
                <label className="field">
                  <span className="field-label">{t("inv-quote-base")}</span>
                  <input
                    type="text"
                    list="inv-currency-codes"
                    aria-label={t("inv-quote-base")}
                    value={quoteBase}
                    onChange={(e) => setQuoteBase(e.target.value)}
                  />
                </label>
                <label className="field">
                  <span className="field-label">{t("inv-quote-currency")}</span>
                  <input
                    type="text"
                    list="inv-currency-codes"
                    aria-label={t("inv-quote-currency")}
                    value={quoteCurrency}
                    onChange={(e) => setQuoteCurrency(e.target.value)}
                  />
                </label>
              </div>

              <datalist id="inv-currency-codes">
                {currencies.map((c) => (
                  <option key={c.code} value={c.code} />
                ))}
              </datalist>

              <div className="form-grid-2">
                <label className="field">
                  <span className="field-label">{t("inv-quote-rate")}</span>
                  <input
                    type="text"
                    className="mono-num"
                    ref={quoteRateInputRef}
                    aria-label={t("inv-quote-rate")}
                    placeholder="0.03"
                    value={quoteRate}
                    onChange={(e) => setQuoteRate(e.target.value)}
                  />
                </label>
                <div className="field">
                  <label htmlFor="inv-quote-as-of" className="field-label">
                    {t("inv-quote-as-of")}
                  </label>
                  <DateInputWithToday
                    id="inv-quote-as-of"
                    value={quoteAsOf}
                    onChange={setQuoteAsOf}
                    today={today}
                    ariaLabel={t("inv-quote-as-of")}
                    inputClassName="mono-num"
                    todayTestId="inv-quote-as-of-today"
                  />
                </div>
              </div>

              {addQuotePreview && (
                <div className="quotes-rate-preview mono-num" data-testid="quotes-rate-preview">
                  {t("quotes-rate-preview", {
                    baseAmount: addQuotePreview.baseAmount,
                    quoteAmount: addQuotePreview.quoteAmount,
                  })}
                </div>
              )}

              <button
                type="submit"
                className="btn-primary btn-sm"
                disabled={readOnly || quoteBusy || !quoteBase.trim() || !quoteRate.trim()}
              >
                {t("inv-quote-add")}
              </button>
            </LedgerWriteForm>

            {quotes.length === 0 ? (
              <div className="field-hint">{t("inv-quotes-empty")}</div>
            ) : (
              <div className="quotes-list" data-testid="quotes-list">
                {quotes.map((q) => {
                  const freshness = classifyQuoteFreshness(q.as_of, today);
                  const freshnessLabel = freshness
                    ? freshness.daysOld === 0
                      ? t("quotes-age-today")
                      : freshness.tone === "stale"
                        ? t("quotes-age-stale-days", { days: freshness.daysOld })
                        : t("quotes-age-days", { days: freshness.daysOld })
                    : null;
                  return (
                    <div
                      key={q.id}
                      className="quote-row"
                      data-testid={`quote-row-${q.id}`}
                      onContextMenu={(e) =>
                        openContextMenu(e, [
                          {
                            id: "copy",
                            label: t("ctx-copy"),
                            onSelect: () => {
                              void copyPlainText(
                                `1 ${q.base_code} = ${formatRationalRate(q.numerator, q.denominator)} ${q.quote_currency} (${formatDate(q.as_of)})`,
                              );
                            },
                          },
                          { id: "div-del", kind: "divider" },
                          {
                            id: "delete",
                            requiresWrite: true,
                            label: t("ctx-delete"),
                            danger: true,
                            onSelect: () => void handleDeleteQuote(q.id),
                          },
                        ])
                      }
                    >
                      <div className="mono-num">
                        <strong>
                          1 {q.base_code} = {formatRationalRate(q.numerator, q.denominator)}{" "}
                          {q.quote_currency}
                        </strong>
                        <div className="quote-row-meta">
                          <span className="field-hint">{formatDate(q.as_of)}</span>
                          {freshness && freshnessLabel && (
                            <span
                              className={`status-badge badge--${freshness.tone}`}
                              data-testid={`quote-age-badge-${q.id}`}
                            >
                              {freshnessLabel}
                            </span>
                          )}
                        </div>
                      </div>
                      <LedgerWriteButton
                        type="button"
                        className="btn-sm btn-danger"
                        onClick={() => void handleDeleteQuote(q.id)}
                      >
                        {t("inv-quote-delete")}
                      </LedgerWriteButton>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </section>
        </div>
      )}

      <FooterAndSnapshot
        maskAmounts={maskAmounts}
        footer={effectiveFooter}
        snapshot={view.snapshot}
        rows={accountRows}
        reportingCurrency={reportingCurrency}
        reportingScale={reportingScale}
        isFiltered={true}
        today={today}
      />
    </section>
  );
});
