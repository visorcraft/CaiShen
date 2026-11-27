import {
  startTransition,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { listen } from "@tauri-apps/api/event";
import caishenIconUrl from "@/assets/caishen-icon.png";
import {
  I18nProvider,
  normalizeLanguagePreference,
  resolveLocale,
  useI18n,
} from "@/i18n/I18nProvider";
import { buildAgendaNotificationLabels } from "@/i18n/fieldLabels";
import { defaultCurrencyScale } from "@/i18n/format";
import { defaultClient, normalizeIpcError, type CaiShenClient } from "@/ipc/client";
import type {
  AccountRowDto,
  AccountSubtypeDto,
  AccountsViewDto,
  AgendaSettingsDto,
  AgendaViewDto,
  AttachmentMetaDto,
  BenefitsRecordDto,
  BookStatusDto,
  BudgetViewDto,
  CardsViewDto,
  CashAccountsViewDto,
  ContributionsOverviewDto,
  CreditScoreDto,
  CurrencyDto,
  CustomColumnDefDto,
  CustomColumnValueDto,
  DeviceSettingsDto,
  ExportableRegistersDto,
  IdentityDocumentDto,
  InvestmentsViewDto,
  LoansViewDto,
  LoyaltyActivityDto,
  LoyaltyProgramDto,
  NeedsReviewDto,
  NetWorthFilterDto,
  NetWorthOverviewDto,
  NotificationSyncDto,
  PersonDto,
  PinnedLinkDto,
  PolicyRowDto,
  PropertiesViewDto,
  QuoteDto,
  RegisterFilterDto,
  RegisterLayoutDto,
  RetirementEducationViewDto,
  SaveBalanceResponseDto,
  SearchHitDto,
  TaxYearDto,
  UndoResponseDto,
  VehicleRowDto,
} from "@/ipc/types";
import {
  applyVisualPreferences,
  normalizeDensity,
  normalizeThemeId,
} from "@/themes/themes";
import { AboutModal } from "./components/AboutModal";
import { AddAccountDialog } from "./components/AddAccountDialog";
import { AddPersonDialog } from "./components/AddPersonDialog";
import { AgendaScreen } from "./components/AgendaScreen";
import { AttachmentsDrawer, type AttachmentTarget } from "./components/AttachmentsDrawer";
import { BackupExportScreen } from "./components/BackupExportScreen";
import { BudgetScreen } from "./components/BudgetScreen";
import { CardsCashExtrasScreen } from "./components/CardsCashExtrasScreen";
import { ContributionsScreen } from "./components/ContributionsScreen";
import { CustomColumnsModal } from "./components/CustomColumnsModal";
import { DisconnectedScreen } from "./components/DisconnectedScreen";
import { IdentityScoresScreen } from "./components/IdentityScoresScreen";
import { InsuranceVehiclesScreen } from "./components/InsuranceVehiclesScreen";
import { InvestmentsQuotesScreen } from "./components/InvestmentsQuotesScreen";
import { LoansPropertyScreen } from "./components/LoansPropertyScreen";
import { LockCurtain } from "./components/LockCurtain";
import { LoyaltyScreen } from "./components/LoyaltyScreen";
import { NeedsReviewScreen } from "./components/NeedsReviewScreen";
import { NetWorthScreen } from "./components/NetWorthScreen";
import { REGISTER_TABS, RegisterGrid, type RegisterTabId } from "./components/RegisterGrid";
import { RetirementEducationScreen } from "./components/RetirementEducationScreen";
import { RowDetailDrawer } from "./components/RowDetailDrawer";
import { SearchBar } from "./components/SearchBar";
import { QuickAppearanceBar, SettingsModal } from "./components/SettingsModal";
import { TaxScreen } from "./components/TaxScreen";
import { UnlockScreen } from "./components/UnlockScreen";

const DEFAULT_SETTINGS: DeviceSettingsDto = {
  theme: "system",
  language: "en",
  high_contrast: false,
  reduced_motion: false,
  density: "normal",
  register_layouts: {},
};

const EMPTY_FOOTER = {
  visible_total_minor: "0",
  person_share_minor: null,
  household_total_minor: "0",
  visible_excluded_count: 0,
  household_excluded_count: 0,
  credit_limit_total_minor: "0",
  pending_total_minor: "0",
  annual_fee_total_minor: "0",
};

const EMPTY_PROPERTY_FOOTER = {
  visible_value_total_minor: "0",
  visible_linked_loan_total_minor: "0",
  visible_equity_total_minor: "0",
  household_value_total_minor: "0",
  visible_excluded_count: 0,
  household_excluded_count: 0,
};

const EMPTY_NET_WORTH: NetWorthOverviewDto = {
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

const DEFAULT_AGENDA_SETTINGS: AgendaSettingsDto = {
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

const EMPTY_AGENDA_VIEW: AgendaViewDto = {
  as_of: "",
  settings: DEFAULT_AGENDA_SETTINGS,
  items: [],
};

const EMPTY_EXPORTABLE: ExportableRegistersDto = {
  book_name: "",
  registers: [],
};

function parseYearMonth(iso?: string | null): { year: number; month: number } {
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
  const now = new Date();
  return { year: now.getUTCFullYear(), month: now.getUTCMonth() + 1 };
}

function emptyBudgetView(year: number, month: number): BudgetViewDto {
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

function emptyContributionsOverview(taxYear: number): ContributionsOverviewDto {
  return {
    tax_year: taxYear,
    starter_notice_visible: false,
    rooms: [],
    limits: [],
    entries: [],
  };
}

type ActiveScreen =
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

type DataArea =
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

const ALL_DATA_AREAS: readonly DataArea[] = [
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

function serializeAccountsBackendFilter(f: RegisterFilterDto): string {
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

function serializeNetWorthFilter(f: NetWorthFilterDto): string {
  return JSON.stringify([f.person_id ?? null, f.include_entities ?? null]);
}

interface AppInnerProps {
  client: CaiShenClient;
  settings: DeviceSettingsDto;
  onUpdateSettings: (next: DeviceSettingsDto) => void;
  onSaveRegisterLayout: (registerKey: string, layout: RegisterLayoutDto) => void;
  onFlushSettingsSave: () => void;
}

function AppInner({
  client,
  settings,
  onUpdateSettings,
  onSaveRegisterLayout,
  onFlushSettingsSave,
}: AppInnerProps) {
  const { t, formatDate, formatError } = useI18n();
  const tRef = useRef(t);
  tRef.current = t;

  const [bookStatus, setBookStatus] = useState<BookStatusDto>({
    unlocked: false,
    idle_minutes: 5,
    reporting_currency: "USD",
    mode: "embedded",
    is_mobile: false,
    disconnected: false,
    keychain_has_token: false,
  });
  const [lastPath, setLastPath] = useState<string | null>(null);
  const [lastHostUrl, setLastHostUrl] = useState<string | null>(null);
  const [screen, setScreen] = useState<ActiveScreen>("needs-review");
  const screenRef = useRef<ActiveScreen>(screen);
  screenRef.current = screen;

  const [registerTab, setRegisterTab] = useState<RegisterTabId>("all");
  const [filter, setFilter] = useState<RegisterFilterDto>({
    include_closed: false,
    include_entities: true,
    sort_by: "name",
    sort_desc: false,
  });

  const [people, setPeople] = useState<PersonDto[]>([]);
  const [reviewData, setReviewData] = useState<NeedsReviewDto>({
    rows: [],
    footer: EMPTY_FOOTER,
    snapshot: null,
    today: "",
  });
  const [accountsView, setAccountsView] = useState<AccountsViewDto>({
    rows: [],
    footer: EMPTY_FOOTER,
    snapshot: null,
    filterable_fields: [],
  });
  const [investmentsView, setInvestmentsView] = useState<InvestmentsViewDto>({
    rows: [],
    footer: EMPTY_FOOTER,
    snapshot: null,
  });
  const [currencies, setCurrencies] = useState<CurrencyDto[]>([]);
  const [quotes, setQuotes] = useState<QuoteDto[]>([]);
  const [retirementView, setRetirementView] = useState<RetirementEducationViewDto>({
    rows: [],
    footer: EMPTY_FOOTER,
    snapshot: null,
  });
  const [subtypes, setSubtypes] = useState<AccountSubtypeDto[]>([]);
  const [benefits, setBenefits] = useState<BenefitsRecordDto[]>([]);
  const [loansView, setLoansView] = useState<LoansViewDto>({
    rows: [],
    footer: EMPTY_FOOTER,
    snapshot: null,
  });
  const [propertiesView, setPropertiesView] = useState<PropertiesViewDto>({
    rows: [],
    footer: EMPTY_PROPERTY_FOOTER,
    snapshot: null,
  });
  const [netWorthFilter, setNetWorthFilter] = useState<NetWorthFilterDto>({});
  const [netWorthOverview, setNetWorthOverview] =
    useState<NetWorthOverviewDto>(EMPTY_NET_WORTH);
  const [policies, setPolicies] = useState<PolicyRowDto[]>([]);
  const [vehicles, setVehicles] = useState<VehicleRowDto[]>([]);
  const [cardsView, setCardsView] = useState<CardsViewDto>({
    rows: [],
    footer: EMPTY_FOOTER,
    snapshot: null,
  });
  const [cashView, setCashView] = useState<CashAccountsViewDto>({
    rows: [],
    footer: EMPTY_FOOTER,
    snapshot: null,
  });
  const [budgetMonth, setBudgetMonth] = useState<{ year: number; month: number } | null>(null);
  const effectiveBudgetYm = useMemo(
    () => budgetMonth ?? parseYearMonth(bookStatus.today),
    [budgetMonth, bookStatus.today],
  );
  const [budgetView, setBudgetView] = useState<BudgetViewDto>(() =>
    emptyBudgetView(new Date().getUTCFullYear(), new Date().getUTCMonth() + 1),
  );
  const [contributionTaxYear, setContributionTaxYear] = useState<number | null>(null);
  const effectiveContributionYear = useMemo(
    () => contributionTaxYear ?? parseYearMonth(bookStatus.today).year,
    [contributionTaxYear, bookStatus.today],
  );
  const [contributionsOverview, setContributionsOverview] = useState<ContributionsOverviewDto>(() =>
    emptyContributionsOverview(new Date().getUTCFullYear()),
  );
  const [taxYears, setTaxYears] = useState<TaxYearDto[]>([]);
  const [pinnedLinks, setPinnedLinks] = useState<PinnedLinkDto[]>([]);
  const [loyaltyPrograms, setLoyaltyPrograms] = useState<LoyaltyProgramDto[]>([]);
  const [loyaltyActivities, setLoyaltyActivities] = useState<LoyaltyActivityDto[]>([]);
  const [identityDocuments, setIdentityDocuments] = useState<IdentityDocumentDto[]>([]);
  const [creditScores, setCreditScores] = useState<CreditScoreDto[]>([]);
  const [latestCreditScores, setLatestCreditScores] = useState<CreditScoreDto[]>([]);
  const [agendaView, setAgendaView] = useState<AgendaViewDto>(EMPTY_AGENDA_VIEW);
  const [lastNotificationSync, setLastNotificationSync] = useState<NotificationSyncDto | null>(
    null,
  );
  const [customColumnDefs, setCustomColumnDefs] = useState<CustomColumnDefDto[]>([]);
  const [customColumnValues, setCustomColumnValues] = useState<CustomColumnValueDto[]>([]);
  const [accountAttachmentsMeta, setAccountAttachmentsMeta] = useState<AttachmentMetaDto[]>([]);
  const [exportableRegisters, setExportableRegisters] =
    useState<ExportableRegistersDto>(EMPTY_EXPORTABLE);

  const [selectedRowId, setSelectedRowId] = useState<number | null>(null);
  const [highlightedRowId, setHighlightedRowId] = useState<number | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [aboutOpen, setAboutOpen] = useState(false);
  const [addPersonOpen, setAddPersonOpen] = useState(false);
  const [addAccountOpen, setAddAccountOpen] = useState(false);
  const [customColumnsOpen, setCustomColumnsOpen] = useState(false);
  const [attachmentTarget, setAttachmentTarget] = useState<AttachmentTarget | null>(null);
  const [lockCurtain, setLockCurtain] = useState<{
    reason: "idle" | "manual" | "background";
  } | null>(null);
  const [lockEpoch, setLockEpoch] = useState(0);
  const [globalError, setGlobalError] = useState<string | null>(null);

  const idleTimerRef = useRef<number | null>(null);
  const sessionGenRef = useRef(0);
  const seqRef = useRef<Record<string, number>>({});
  const loadedAreasRef = useRef<Set<DataArea>>(new Set());
  const dirtyAreasRef = useRef<Set<DataArea>>(new Set());
  const unlockedInitGenRef = useRef<number>(-1);
  const lastFetchedAccountsFilterKeyRef = useRef<string | null>(null);
  const lastFetchedNetWorthKeyRef = useRef<string | null>(null);
  const lastFetchedBudgetKeyRef = useRef<string | null>(null);
  const lastFetchedContribYearRef = useRef<number | null>(null);
  const bookUnlockedRef = useRef(bookStatus.unlocked);
  bookUnlockedRef.current = bookStatus.unlocked;
  const hasCustomColumnsRef = useRef(customColumnDefs.length > 0);
  hasCustomColumnsRef.current = customColumnDefs.length > 0;

  // Backend filter for listAccounts: intentionally EXCLUDES `sort_by` and `sort_desc`
  // because RegisterGrid sorts client-side using cached Intl.Collator, so column sort
  // clicks never trigger a backend reload.
  const accountsBackendFilter = useMemo<RegisterFilterDto>(() => {
    const tabSpec = REGISTER_TABS.find((tb) => tb.id === registerTab);
    return {
      person_id: filter.person_id ?? null,
      include_closed: Boolean(filter.include_closed),
      include_entities: filter.include_entities !== false,
      kinds: tabSpec?.kinds ? [...tabSpec.kinds] : null,
      bucket: filter.bucket ?? null,
      as_of: filter.as_of ?? null,
      filter_field: filter.filter_field ?? null,
      filter_value: filter.filter_value ?? null,
    };
  }, [
    registerTab,
    filter.person_id,
    filter.include_closed,
    filter.include_entities,
    filter.bucket,
    filter.as_of,
    filter.filter_field,
    filter.filter_value,
  ]);
  const accountsBackendFilterRef = useRef(accountsBackendFilter);
  accountsBackendFilterRef.current = accountsBackendFilter;
  const accountsBackendFilterKey = useMemo(
    () => serializeAccountsBackendFilter(accountsBackendFilter),
    [accountsBackendFilter],
  );

  const netWorthFilterRef = useRef(netWorthFilter);
  netWorthFilterRef.current = netWorthFilter;
  const netWorthFilterKey = useMemo(
    () => serializeNetWorthFilter(netWorthFilter),
    [netWorthFilter],
  );

  const effectiveBudgetYmRef = useRef(effectiveBudgetYm);
  effectiveBudgetYmRef.current = effectiveBudgetYm;
  const effectiveBudgetKey = `${effectiveBudgetYm.year}-${effectiveBudgetYm.month}`;

  const effectiveContributionYearRef = useRef(effectiveContributionYear);
  effectiveContributionYearRef.current = effectiveContributionYear;

  const isRegisterFilteredRef = useRef(false);
  isRegisterFilteredRef.current = Boolean(
    registerTab !== "all" ||
      filter.person_id != null ||
      (filter.filter_field && filter.filter_value && filter.filter_value.trim().length > 0) ||
      filter.include_closed ||
      filter.include_entities === false,
  );

  const nextSeq = useCallback((key: string): number => {
    const next = (seqRef.current[key] ?? 0) + 1;
    seqRef.current[key] = next;
    return next;
  }, []);

  const isCurrent = useCallback((key: string, gen: number, seq: number): boolean => {
    return sessionGenRef.current === gen && seqRef.current[key] === seq;
  }, []);

  const resetFetchTracking = useCallback(() => {
    seqRef.current = {};
    loadedAreasRef.current.clear();
    dirtyAreasRef.current.clear();
    lastFetchedAccountsFilterKeyRef.current = null;
    lastFetchedNetWorthKeyRef.current = null;
    lastFetchedBudgetKeyRef.current = null;
    lastFetchedContribYearRef.current = null;
  }, []);

  const markDirty = useCallback((areas?: readonly DataArea[]) => {
    const list = areas ?? ALL_DATA_AREAS;
    for (const area of list) {
      dirtyAreasRef.current.add(area);
    }
  }, []);

  const markDirtyExcept = useCallback((...keepClean: DataArea[]) => {
    const keepSet = new Set<DataArea>(keepClean);
    for (const area of ALL_DATA_AREAS) {
      if (!keepSet.has(area)) {
        dirtyAreasRef.current.add(area);
      }
    }
  }, []);

  const needsLoad = useCallback((area: DataArea, force?: boolean): boolean => {
    return Boolean(force || !loadedAreasRef.current.has(area) || dirtyAreasRef.current.has(area));
  }, []);

  const markClean = useCallback((...areas: DataArea[]) => {
    for (const area of areas) {
      loadedAreasRef.current.add(area);
      dirtyAreasRef.current.delete(area);
    }
  }, []);

  const purgeBookMemory = useCallback(() => {
    resetFetchTracking();
    setPeople([]);
    setReviewData({
      rows: [],
      footer: EMPTY_FOOTER,
      snapshot: null,
      today: "",
    });
    setAccountsView({
      rows: [],
      footer: EMPTY_FOOTER,
      snapshot: null,
      filterable_fields: [],
    });
    setInvestmentsView({
      rows: [],
      footer: EMPTY_FOOTER,
      snapshot: null,
    });
    setCurrencies([]);
    setQuotes([]);
    setRetirementView({
      rows: [],
      footer: EMPTY_FOOTER,
      snapshot: null,
    });
    setSubtypes([]);
    setBenefits([]);
    setLoansView({
      rows: [],
      footer: EMPTY_FOOTER,
      snapshot: null,
    });
    setPropertiesView({
      rows: [],
      footer: EMPTY_PROPERTY_FOOTER,
      snapshot: null,
    });
    setNetWorthOverview(EMPTY_NET_WORTH);
    setNetWorthFilter({});
    setPolicies([]);
    setVehicles([]);
    setCardsView({
      rows: [],
      footer: EMPTY_FOOTER,
      snapshot: null,
    });
    setCashView({
      rows: [],
      footer: EMPTY_FOOTER,
      snapshot: null,
    });
    setBudgetMonth(null);
    setBudgetView(emptyBudgetView(new Date().getUTCFullYear(), new Date().getUTCMonth() + 1));
    setContributionTaxYear(null);
    setContributionsOverview(emptyContributionsOverview(new Date().getUTCFullYear()));
    setTaxYears([]);
    setPinnedLinks([]);
    setLoyaltyPrograms([]);
    setLoyaltyActivities([]);
    setIdentityDocuments([]);
    setCreditScores([]);
    setLatestCreditScores([]);
    setAgendaView(EMPTY_AGENDA_VIEW);
    setLastNotificationSync(null);
    setCustomColumnDefs([]);
    setCustomColumnValues([]);
    setAccountAttachmentsMeta([]);
    setExportableRegisters(EMPTY_EXPORTABLE);
    setSelectedRowId(null);
    setHighlightedRowId(null);
    setAddPersonOpen(false);
    setAddAccountOpen(false);
    setCustomColumnsOpen(false);
    setAttachmentTarget(null);
    setGlobalError(null);
    setLockEpoch((n) => n + 1);
  }, [resetFetchTracking]);

  const performLock = useCallback(
    async (reason: "idle" | "manual" | "background") => {
      // Flush any pending debounced column-layout save before locking.
      onFlushSettingsSave();

      // Increment monotonic session generation SYNCHRONOUSLY so any in-flight reads
      // or downloads abort immediately and can never restore state after lock.
      sessionGenRef.current += 1;
      const lockGen = sessionGenRef.current;

      if (idleTimerRef.current !== null) {
        window.clearTimeout(idleTimerRef.current);
        idleTimerRef.current = null;
      }

      // Purge all secrets/book data and mount the solid privacy curtain SYNCHRONOUSLY
      // BEFORE awaiting IPC lock_book() so an in-flight RPC can never stall masking.
      purgeBookMemory();
      setBookStatus((prev) => ({
        ...prev,
        unlocked: false,
        disconnected: false,
      }));
      setLockCurtain({ reason });

      try {
        await client.lockBook();
      } catch {
        // Always remain locked with purged UI state even if backend is already locked.
      }
      if (sessionGenRef.current !== lockGen) {
        return;
      }
      // Refresh keychain status metadata while staying locked.
      try {
        const fresh = await client.bookStatus();
        if (sessionGenRef.current !== lockGen) {
          return;
        }
        setBookStatus((prev) => ({
          ...prev,
          unlocked: false,
          disconnected: false,
          is_mobile: fresh.is_mobile ?? prev.is_mobile,
          keychain_has_token: fresh.keychain_has_token ?? prev.keychain_has_token,
          host_url: fresh.host_url ?? prev.host_url,
        }));
      } catch {
        // Keep locked state on error.
      }
    },
    [client, onFlushSettingsSave, purgeBookMemory],
  );

  const handleLockedError = useCallback(() => {
    void performLock("manual");
  }, [performLock]);

  const handleFetchError = useCallback(
    (err: unknown, key: string, gen: number, seq: number) => {
      if (!isCurrent(key, gen, seq)) {
        return;
      }
      const ipcErr = normalizeIpcError(err);
      if (ipcErr.code === "locked") {
        handleLockedError();
        return;
      }
      if (ipcErr.code === "disconnected") {
        sessionGenRef.current += 1;
        purgeBookMemory();
        setBookStatus((prev) => ({
          ...prev,
          unlocked: false,
          disconnected: true,
        }));
        return;
      }
      setGlobalError(formatError(ipcErr.code));
    },
    [formatError, handleLockedError, isCurrent, purgeBookMemory],
  );

  // ---- Scoped Fetchers with per-fetcher monotonic request sequence guards (C1) ----

  const refreshCore = useCallback(
    async (opts?: { knownStatus?: BookStatusDto }): Promise<boolean> => {
      const gen = sessionGenRef.current;
      const seq = nextSeq("core");
      try {
        const [status, peopleList, currencyList, subtypeList] = await Promise.all([
          opts?.knownStatus ? Promise.resolve(opts.knownStatus) : client.bookStatus(),
          client.listPeople(),
          client.listCurrencies(),
          client.listAccountSubtypes(),
        ]);
        if (!isCurrent("core", gen, seq)) {
          return false;
        }
        if (!status.unlocked || status.disconnected) {
          sessionGenRef.current += 1;
          purgeBookMemory();
          setBookStatus(status);
          return false;
        }
        setBookStatus(status);
        if (status.path) {
          setLastPath(status.path);
        }
        if (status.host_url) {
          setLastHostUrl(status.host_url);
        }
        setPeople(peopleList);
        setCurrencies(currencyList);
        setSubtypes(subtypeList);
        markClean("core");
        setGlobalError(null);
        return true;
      } catch (err) {
        handleFetchError(err, "core", gen, seq);
        return false;
      }
    },
    [client, handleFetchError, isCurrent, markClean, nextSeq, purgeBookMemory],
  );

  const refreshNeedsReview = useCallback(async () => {
    const gen = sessionGenRef.current;
    const seq = nextSeq("needs-review");
    try {
      const review = await client.needsReview();
      if (!isCurrent("needs-review", gen, seq)) {
        return;
      }
      setReviewData(review);
      markClean("needs-review");
      setGlobalError(null);
    } catch (err) {
      handleFetchError(err, "needs-review", gen, seq);
    }
  }, [client, handleFetchError, isCurrent, markClean, nextSeq]);

  const refreshAccounts = useCallback(
    async (filterOverride?: RegisterFilterDto) => {
      const targetFilter = filterOverride ?? accountsBackendFilterRef.current;
      const filterKey = serializeAccountsBackendFilter(targetFilter);
      const gen = sessionGenRef.current;
      const seq = nextSeq("accounts");
      lastFetchedAccountsFilterKeyRef.current = filterKey;
      try {
        const accounts = await client.listAccounts(targetFilter);
        if (!isCurrent("accounts", gen, seq)) {
          return;
        }
        setAccountsView(accounts);
        lastFetchedAccountsFilterKeyRef.current = filterKey;
        markClean("accounts");
        setGlobalError(null);
      } catch (err) {
        handleFetchError(err, "accounts", gen, seq);
      }
    },
    [client, handleFetchError, isCurrent, markClean, nextSeq],
  );

  const refreshRegisterMeta = useCallback(async () => {
    const gen = sessionGenRef.current;
    const seq = nextSeq("register-meta");
    try {
      const [customDefsList, accountCustomVals, accountAttMetaList] = await Promise.all([
        client.listCustomColumnDefs(),
        client.listCustomColumnValues("account"),
        client.listAttachmentsMeta("account"),
      ]);
      if (!isCurrent("register-meta", gen, seq)) {
        return;
      }
      setCustomColumnDefs(customDefsList);
      setCustomColumnValues(accountCustomVals);
      setAccountAttachmentsMeta(accountAttMetaList);
      markClean("register-meta");
      setGlobalError(null);
    } catch (err) {
      handleFetchError(err, "register-meta", gen, seq);
    }
  }, [client, handleFetchError, isCurrent, markClean, nextSeq]);

  const runBackgroundNotificationSync = useCallback(async () => {
    const gen = sessionGenRef.current;
    const seq = nextSeq("notif-sync");
    try {
      const notifLabels = buildAgendaNotificationLabels(tRef.current);
      const notifSync = await client.syncAgendaNotifications(null, notifLabels);
      if (!isCurrent("notif-sync", gen, seq)) {
        return;
      }
      setLastNotificationSync(notifSync);
    } catch {
      // Background OS notification sync must never interrupt or block foreground UI.
    }
  }, [client, isCurrent, nextSeq]);

  const refreshAgenda = useCallback(async () => {
    const gen = sessionGenRef.current;
    const seq = nextSeq("agenda");
    try {
      const agendaData = await client.getAgenda();
      if (!isCurrent("agenda", gen, seq)) {
        return;
      }
      setAgendaView(agendaData);
      markClean("agenda");
      setGlobalError(null);
    } catch (err) {
      handleFetchError(err, "agenda", gen, seq);
    }
  }, [client, handleFetchError, isCurrent, markClean, nextSeq]);

  const refreshNetWorth = useCallback(
    async (filterOverride?: NetWorthFilterDto) => {
      const targetFilter = filterOverride ?? netWorthFilterRef.current;
      const filterKey = serializeNetWorthFilter(targetFilter);
      const gen = sessionGenRef.current;
      const seq = nextSeq("net-worth");
      lastFetchedNetWorthKeyRef.current = filterKey;
      try {
        const netWorth = await client.netWorthOverview(targetFilter);
        if (!isCurrent("net-worth", gen, seq)) {
          return;
        }
        setNetWorthOverview(netWorth);
        markClean("net-worth");
        setGlobalError(null);
      } catch (err) {
        handleFetchError(err, "net-worth", gen, seq);
      }
    },
    [client, handleFetchError, isCurrent, markClean, nextSeq],
  );

  const refreshInvestments = useCallback(async () => {
    const gen = sessionGenRef.current;
    const seq = nextSeq("investments");
    try {
      const [investments, currencyList, quoteList] = await Promise.all([
        client.listInvestments(),
        client.listCurrencies(),
        client.listQuotes(),
      ]);
      if (!isCurrent("investments", gen, seq)) {
        return;
      }
      setInvestmentsView(investments);
      setCurrencies(currencyList);
      setQuotes(quoteList);
      markClean("investments");
      setGlobalError(null);
    } catch (err) {
      handleFetchError(err, "investments", gen, seq);
    }
  }, [client, handleFetchError, isCurrent, markClean, nextSeq]);

  const refreshRetirement = useCallback(async () => {
    const gen = sessionGenRef.current;
    const seq = nextSeq("retirement");
    try {
      const [retirement, subtypeList, benefitsList] = await Promise.all([
        client.listRetirementAndEducation(),
        client.listAccountSubtypes(),
        client.listBenefitsRecords(),
      ]);
      if (!isCurrent("retirement", gen, seq)) {
        return;
      }
      setRetirementView(retirement);
      setSubtypes(subtypeList);
      setBenefits(benefitsList);
      markClean("retirement");
      setGlobalError(null);
    } catch (err) {
      handleFetchError(err, "retirement", gen, seq);
    }
  }, [client, handleFetchError, isCurrent, markClean, nextSeq]);

  const refreshLoansProperty = useCallback(async () => {
    const gen = sessionGenRef.current;
    const seq = nextSeq("loans-property");
    try {
      const [loans, properties, policyList] = await Promise.all([
        client.listLoans(),
        client.listProperties(),
        client.listPolicies(),
      ]);
      if (!isCurrent("loans-property", gen, seq)) {
        return;
      }
      setLoansView(loans);
      setPropertiesView(properties);
      setPolicies(policyList);
      markClean("loans-property");
      setGlobalError(null);
    } catch (err) {
      handleFetchError(err, "loans-property", gen, seq);
    }
  }, [client, handleFetchError, isCurrent, markClean, nextSeq]);

  const refreshInsuranceVehicles = useCallback(async () => {
    const gen = sessionGenRef.current;
    const seq = nextSeq("insurance-vehicles");
    const accFilter = needsLoad("accounts") ? accountsBackendFilterRef.current : null;
    const accFilterKey = accFilter ? serializeAccountsBackendFilter(accFilter) : null;
    const accSeq = accFilter ? nextSeq("accounts") : 0;
    try {
      const [policyList, vehicleList, properties, accounts] = await Promise.all([
        client.listPolicies(),
        client.listVehicles(),
        client.listProperties(),
        accFilter ? client.listAccounts(accFilter) : Promise.resolve(null),
      ]);
      if (!isCurrent("insurance-vehicles", gen, seq)) {
        return;
      }
      setPolicies(policyList);
      setVehicles(vehicleList);
      setPropertiesView(properties);
      if (accounts && accFilterKey !== null && isCurrent("accounts", gen, accSeq)) {
        setAccountsView(accounts);
        lastFetchedAccountsFilterKeyRef.current = accFilterKey;
        markClean("accounts");
      }
      markClean("insurance-vehicles");
      setGlobalError(null);
    } catch (err) {
      handleFetchError(err, "insurance-vehicles", gen, seq);
    }
  }, [client, handleFetchError, isCurrent, markClean, needsLoad, nextSeq]);

  const refreshCardsCash = useCallback(async () => {
    const gen = sessionGenRef.current;
    const seq = nextSeq("cards-cash");
    const accFilter = needsLoad("accounts") ? accountsBackendFilterRef.current : null;
    const accFilterKey = accFilter ? serializeAccountsBackendFilter(accFilter) : null;
    const accSeq = accFilter ? nextSeq("accounts") : 0;
    try {
      const [cards, cashAccounts, accounts] = await Promise.all([
        client.listCards(),
        client.listCashAccounts(),
        accFilter ? client.listAccounts(accFilter) : Promise.resolve(null),
      ]);
      if (!isCurrent("cards-cash", gen, seq)) {
        return;
      }
      setCardsView(cards);
      setCashView(cashAccounts);
      if (accounts && accFilterKey !== null && isCurrent("accounts", gen, accSeq)) {
        setAccountsView(accounts);
        lastFetchedAccountsFilterKeyRef.current = accFilterKey;
        markClean("accounts");
      }
      markClean("cards-cash");
      setGlobalError(null);
    } catch (err) {
      handleFetchError(err, "cards-cash", gen, seq);
    }
  }, [client, handleFetchError, isCurrent, markClean, needsLoad, nextSeq]);

  const refreshBudget = useCallback(
    async (opts?: { ym?: { year: number; month: number }; includeDeps?: boolean }) => {
      const ym = opts?.ym ?? effectiveBudgetYmRef.current;
      const key = `${ym.year}-${ym.month}`;
      const gen = sessionGenRef.current;
      const seq = nextSeq("budget");
      lastFetchedBudgetKeyRef.current = key;
      const accFilter =
        opts?.includeDeps && needsLoad("accounts") ? accountsBackendFilterRef.current : null;
      const accFilterKey = accFilter ? serializeAccountsBackendFilter(accFilter) : null;
      const accSeq = accFilter ? nextSeq("accounts") : 0;
      const fetchPropsAndPolicies = Boolean(
        opts?.includeDeps && (needsLoad("loans-property") || needsLoad("insurance-vehicles")),
      );
      try {
        const [budget, accounts, properties, policyList] = await Promise.all([
          client.getBudgetView(ym.year, ym.month),
          accFilter ? client.listAccounts(accFilter) : Promise.resolve(null),
          fetchPropsAndPolicies ? client.listProperties() : Promise.resolve(null),
          fetchPropsAndPolicies ? client.listPolicies() : Promise.resolve(null),
        ]);
        if (!isCurrent("budget", gen, seq)) {
          return;
        }
        setBudgetView(budget);
        if (accounts && accFilterKey !== null && isCurrent("accounts", gen, accSeq)) {
          setAccountsView(accounts);
          lastFetchedAccountsFilterKeyRef.current = accFilterKey;
          markClean("accounts");
        }
        if (properties) {
          setPropertiesView(properties);
        }
        if (policyList) {
          setPolicies(policyList);
        }
        markClean("budget");
        setGlobalError(null);
      } catch (err) {
        handleFetchError(err, "budget", gen, seq);
      }
    },
    [client, handleFetchError, isCurrent, markClean, needsLoad, nextSeq],
  );

  const refreshContributions = useCallback(
    async (opts?: { year?: number; includeDeps?: boolean }) => {
      const yr = opts?.year ?? effectiveContributionYearRef.current;
      const gen = sessionGenRef.current;
      const seq = nextSeq("contributions");
      lastFetchedContribYearRef.current = yr;
      const accFilter =
        opts?.includeDeps && needsLoad("accounts") ? accountsBackendFilterRef.current : null;
      const accFilterKey = accFilter ? serializeAccountsBackendFilter(accFilter) : null;
      const accSeq = accFilter ? nextSeq("accounts") : 0;
      const fetchSubtypes = Boolean(opts?.includeDeps && needsLoad("core"));
      try {
        const [contributions, accounts, subtypeList] = await Promise.all([
          client.getContributionsOverview(yr),
          accFilter ? client.listAccounts(accFilter) : Promise.resolve(null),
          fetchSubtypes ? client.listAccountSubtypes() : Promise.resolve(null),
        ]);
        if (!isCurrent("contributions", gen, seq)) {
          return;
        }
        setContributionsOverview(contributions);
        if (accounts && accFilterKey !== null && isCurrent("accounts", gen, accSeq)) {
          setAccountsView(accounts);
          lastFetchedAccountsFilterKeyRef.current = accFilterKey;
          markClean("accounts");
        }
        if (subtypeList) {
          setSubtypes(subtypeList);
        }
        markClean("contributions");
        setGlobalError(null);
      } catch (err) {
        handleFetchError(err, "contributions", gen, seq);
      }
    },
    [client, handleFetchError, isCurrent, markClean, needsLoad, nextSeq],
  );

  const refreshTax = useCallback(async () => {
    const gen = sessionGenRef.current;
    const seq = nextSeq("tax");
    const accFilter = needsLoad("accounts") ? accountsBackendFilterRef.current : null;
    const accFilterKey = accFilter ? serializeAccountsBackendFilter(accFilter) : null;
    const accSeq = accFilter ? nextSeq("accounts") : 0;
    try {
      const [taxYearList, pinnedLinkList, accounts] = await Promise.all([
        client.listTaxYears(),
        client.listPinnedLinks(),
        accFilter ? client.listAccounts(accFilter) : Promise.resolve(null),
      ]);
      if (!isCurrent("tax", gen, seq)) {
        return;
      }
      setTaxYears(taxYearList);
      setPinnedLinks(pinnedLinkList);
      if (accounts && accFilterKey !== null && isCurrent("accounts", gen, accSeq)) {
        setAccountsView(accounts);
        lastFetchedAccountsFilterKeyRef.current = accFilterKey;
        markClean("accounts");
      }
      markClean("tax");
      setGlobalError(null);
    } catch (err) {
      handleFetchError(err, "tax", gen, seq);
    }
  }, [client, handleFetchError, isCurrent, markClean, needsLoad, nextSeq]);

  const refreshLoyalty = useCallback(async () => {
    const gen = sessionGenRef.current;
    const seq = nextSeq("loyalty");
    const accFilter = needsLoad("accounts") ? accountsBackendFilterRef.current : null;
    const accFilterKey = accFilter ? serializeAccountsBackendFilter(accFilter) : null;
    const accSeq = accFilter ? nextSeq("accounts") : 0;
    try {
      const [loyaltyProgramList, loyaltyActivityList, accounts] = await Promise.all([
        client.listLoyaltyPrograms(),
        client.listLoyaltyActivities(),
        accFilter ? client.listAccounts(accFilter) : Promise.resolve(null),
      ]);
      if (!isCurrent("loyalty", gen, seq)) {
        return;
      }
      setLoyaltyPrograms(loyaltyProgramList);
      setLoyaltyActivities(loyaltyActivityList);
      if (accounts && accFilterKey !== null && isCurrent("accounts", gen, accSeq)) {
        setAccountsView(accounts);
        lastFetchedAccountsFilterKeyRef.current = accFilterKey;
        markClean("accounts");
      }
      markClean("loyalty");
      setGlobalError(null);
    } catch (err) {
      handleFetchError(err, "loyalty", gen, seq);
    }
  }, [client, handleFetchError, isCurrent, markClean, needsLoad, nextSeq]);

  const refreshIdentity = useCallback(async () => {
    const gen = sessionGenRef.current;
    const seq = nextSeq("identity");
    try {
      const [identityDocList, creditScoreList, latestScoreList] = await Promise.all([
        client.listIdentityDocuments(),
        client.listCreditScores(),
        client.listLatestCreditScores(),
      ]);
      if (!isCurrent("identity", gen, seq)) {
        return;
      }
      setIdentityDocuments(identityDocList);
      setCreditScores(creditScoreList);
      setLatestCreditScores(latestScoreList);
      markClean("identity");
      setGlobalError(null);
    } catch (err) {
      handleFetchError(err, "identity", gen, seq);
    }
  }, [client, handleFetchError, isCurrent, markClean, nextSeq]);

  const refreshBackupExport = useCallback(async () => {
    const gen = sessionGenRef.current;
    const seq = nextSeq("backup-export");
    try {
      const exportableRegs = await client.listExportableRegisters();
      if (!isCurrent("backup-export", gen, seq)) {
        return;
      }
      setExportableRegisters(exportableRegs);
      markClean("backup-export");
      setGlobalError(null);
    } catch (err) {
      handleFetchError(err, "backup-export", gen, seq);
    }
  }, [client, handleFetchError, isCurrent, markClean, nextSeq]);

  const refreshScreen = useCallback(
    async (
      targetScreen: ActiveScreen,
      opts?: { force?: boolean; includeCore?: boolean; knownStatus?: BookStatusDto },
    ) => {
      const force = Boolean(opts?.force);
      const tasks: Promise<unknown>[] = [];

      if (opts?.includeCore || needsLoad("core")) {
        tasks.push(refreshCore({ knownStatus: opts?.knownStatus }));
      }

      switch (targetScreen) {
        case "needs-review":
          if (needsLoad("needs-review", force)) {
            tasks.push(refreshNeedsReview());
          }
          break;
        case "register": {
          const curFilterKey = serializeAccountsBackendFilter(accountsBackendFilterRef.current);
          if (
            needsLoad("accounts", force) ||
            lastFetchedAccountsFilterKeyRef.current !== curFilterKey
          ) {
            tasks.push(refreshAccounts(accountsBackendFilterRef.current));
          }
          if (needsLoad("register-meta", force)) {
            tasks.push(refreshRegisterMeta());
          }
          break;
        }
        case "agenda":
          if (needsLoad("agenda", force)) {
            tasks.push(refreshAgenda());
          }
          break;
        case "net-worth": {
          const curNwKey = serializeNetWorthFilter(netWorthFilterRef.current);
          if (needsLoad("net-worth", force) || lastFetchedNetWorthKeyRef.current !== curNwKey) {
            tasks.push(refreshNetWorth(netWorthFilterRef.current));
          }
          break;
        }
        case "investments":
          if (needsLoad("investments", force)) {
            tasks.push(refreshInvestments());
          }
          break;
        case "retirement":
          if (needsLoad("retirement", force)) {
            tasks.push(refreshRetirement());
          }
          break;
        case "loans-property":
          if (needsLoad("loans-property", force)) {
            tasks.push(refreshLoansProperty());
          }
          break;
        case "insurance-vehicles":
          if (needsLoad("insurance-vehicles", force)) {
            tasks.push(refreshInsuranceVehicles());
          }
          break;
        case "cards-cash":
          if (needsLoad("cards-cash", force)) {
            tasks.push(refreshCardsCash());
          }
          break;
        case "budget": {
          const ym = effectiveBudgetYmRef.current;
          const curKey = `${ym.year}-${ym.month}`;
          if (needsLoad("budget", force) || lastFetchedBudgetKeyRef.current !== curKey) {
            tasks.push(refreshBudget({ ym, includeDeps: true }));
          }
          break;
        }
        case "contributions": {
          const yr = effectiveContributionYearRef.current;
          if (needsLoad("contributions", force) || lastFetchedContribYearRef.current !== yr) {
            tasks.push(refreshContributions({ year: yr, includeDeps: true }));
          }
          break;
        }
        case "tax":
          if (needsLoad("tax", force)) {
            tasks.push(refreshTax());
          }
          break;
        case "loyalty":
          if (needsLoad("loyalty", force)) {
            tasks.push(refreshLoyalty());
          }
          break;
        case "identity":
          if (needsLoad("identity", force)) {
            tasks.push(refreshIdentity());
          }
          break;
        case "backup-export":
          if (needsLoad("backup-export", force)) {
            tasks.push(refreshBackupExport());
          }
          break;
      }

      if (tasks.length > 0) {
        await Promise.all(tasks);
      }
    },
    [
      needsLoad,
      refreshAccounts,
      refreshAgenda,
      refreshBackupExport,
      refreshBudget,
      refreshCardsCash,
      refreshContributions,
      refreshCore,
      refreshIdentity,
      refreshInsuranceVehicles,
      refreshInvestments,
      refreshLoansProperty,
      refreshLoyalty,
      refreshNeedsReview,
      refreshNetWorth,
      refreshRegisterMeta,
      refreshRetirement,
      refreshTax,
    ],
  );

  // Scoped mutation handler: marks other screens dirty lazily and refreshes ONLY the active screen.
  const handleActiveScreenMutation = useCallback(async () => {
    markDirty();
    await refreshScreen(screenRef.current, { force: true });
  }, [markDirty, refreshScreen]);

  // Agenda settings change: refresh agenda AND sync OS notifications once in background.
  const handleAgendaDataUpdated = useCallback(async () => {
    markDirty();
    await refreshAgenda();
    void runBackgroundNotificationSync();
  }, [markDirty, refreshAgenda, runBackgroundNotificationSync]);

  // Topbar Refresh button: refreshes core + active screen ONLY (marks other screens dirty).
  const handleManualRefresh = useCallback(async () => {
    markDirty();
    await refreshScreen(screenRef.current, { force: true, includeCore: true });
  }, [markDirty, refreshScreen]);

  // Modal mutations (Add Person / Add Account / Custom Columns / Attachments).
  const handleCoreEntityCreated = useCallback(async () => {
    markDirty();
    await refreshScreen(screenRef.current, { force: true, includeCore: true });
  }, [markDirty, refreshScreen]);

  const handleCustomColumnsUpdated = useCallback(async () => {
    markDirty();
    await refreshRegisterMeta();
  }, [markDirty, refreshRegisterMeta]);

  const handleAttachmentsUpdated = useCallback(async () => {
    await refreshRegisterMeta();
  }, [refreshRegisterMeta]);

  // Instant RegisterGrid local patches (C1): update row, footer, and snapshot immediately
  // from SaveBalanceResponseDto / UndoResponseDto without awaiting any 32-IPC reload!
  const handleRegisterBalanceSaved = useCallback(
    (res: SaveBalanceResponseDto) => {
      setAccountsView((prev) => ({
        ...prev,
        rows: prev.rows.map((r) => (r.id === res.row.id ? res.row : r)),
        footer: res.footer,
        snapshot: res.snapshot !== undefined ? res.snapshot : prev.snapshot,
      }));
      markDirtyExcept("core", "accounts", "register-meta");
      if (isRegisterFilteredRef.current) {
        // Keep filtered visible/person totals exact in background without blocking Tab/Enter.
        void refreshAccounts(accountsBackendFilterRef.current);
      }
    },
    [markDirtyExcept, refreshAccounts],
  );

  const handleRegisterUndoApplied = useCallback(
    (res: UndoResponseDto) => {
      if (res.row) {
        const updatedRow = res.row;
        setAccountsView((prev) => ({
          ...prev,
          rows: prev.rows.map((r) => (r.id === updatedRow.id ? updatedRow : r)),
          footer: res.footer ?? prev.footer,
          snapshot: res.snapshot !== undefined ? res.snapshot : prev.snapshot,
        }));
      }
      markDirtyExcept("core", "accounts", "register-meta");
      if (isRegisterFilteredRef.current || !res.row) {
        void refreshAccounts(accountsBackendFilterRef.current);
      }
      if (res.status === "undone" && hasCustomColumnsRef.current) {
        void refreshRegisterMeta();
      }
    },
    [markDirtyExcept, refreshAccounts, refreshRegisterMeta],
  );

  const handleRegisterCustomValueSaved = useCallback(
    (
      defId: number,
      recordId: number,
      saved: CustomColumnValueDto | null,
      nextRowVersion: number,
    ) => {
      setCustomColumnValues((prev) => {
        const idx = prev.findIndex(
          (v) => v.column_def_id === defId && v.record_id === recordId,
        );
        if (saved === null) {
          if (idx < 0) return prev;
          const next = [...prev];
          next.splice(idx, 1);
          return next;
        }
        if (idx >= 0) {
          const next = [...prev];
          next[idx] = saved;
          return next;
        }
        return [...prev, saved];
      });
      setAccountsView((prev) => ({
        ...prev,
        rows: prev.rows.map((r) =>
          r.id === recordId ? { ...r, version: Math.max(r.version, nextRowVersion) } : r,
        ),
      }));
      markDirtyExcept("core", "accounts", "register-meta");
    },
    [markDirtyExcept],
  );

  const navigateToScreen = useCallback(
    (nextScreen: ActiveScreen) => {
      if (bookUnlockedRef.current) {
        void refreshScreen(nextScreen);
      }
      startTransition(() => {
        setScreen(nextScreen);
      });
    },
    [refreshScreen],
  );

  // Initial status probe.
  useEffect(() => {
    let cancelled = false;
    const gen = sessionGenRef.current;
    void client
      .bookStatus()
      .then((status) => {
        if (cancelled || sessionGenRef.current !== gen) {
          return;
        }
        setBookStatus(status);
        if (status.path) {
          setLastPath(status.path);
        }
        if (status.host_url) {
          setLastHostUrl(status.host_url);
        }
      })
      .catch(() => {
        // Remain on unlock screen if status cannot be read.
      });
    return () => {
      cancelled = true;
    };
  }, [client]);

  // On initial unlock for a session: load core + active screen ONLY, and fire OS notification
  // sync once in the background (non-blocking).
  useEffect(() => {
    if (!bookStatus.unlocked) {
      unlockedInitGenRef.current = -1;
      return;
    }
    const gen = sessionGenRef.current;
    if (unlockedInitGenRef.current === gen) {
      return;
    }
    unlockedInitGenRef.current = gen;
    void refreshScreen(screenRef.current, {
      force: true,
      includeCore: true,
      knownStatus: bookStatus,
    });
    void runBackgroundNotificationSync();
  }, [bookStatus, refreshScreen, runBackgroundNotificationSync]);

  // Scoped reload when register backend filters change (tab / person / field / debounced value /
  // closed / entities). Sorting is client-side and does NOT change `accountsBackendFilterKey`!
  useEffect(() => {
    if (!bookStatus.unlocked || screen !== "register") {
      return;
    }
    if (lastFetchedAccountsFilterKeyRef.current === accountsBackendFilterKey) {
      return;
    }
    void refreshAccounts(accountsBackendFilterRef.current);
  }, [bookStatus.unlocked, screen, accountsBackendFilterKey, refreshAccounts]);

  // Scoped reload when Net Worth filter changes (1 IPC!).
  useEffect(() => {
    if (!bookStatus.unlocked || screen !== "net-worth") {
      return;
    }
    if (lastFetchedNetWorthKeyRef.current === netWorthFilterKey) {
      return;
    }
    void refreshNetWorth(netWorthFilterRef.current);
  }, [bookStatus.unlocked, screen, netWorthFilterKey, refreshNetWorth]);

  // Scoped reload when Budget month steps (1 IPC!).
  useEffect(() => {
    if (!bookStatus.unlocked || screen !== "budget") {
      return;
    }
    if (lastFetchedBudgetKeyRef.current === effectiveBudgetKey) {
      return;
    }
    void refreshBudget({ ym: effectiveBudgetYmRef.current, includeDeps: false });
  }, [bookStatus.unlocked, screen, effectiveBudgetKey, refreshBudget]);

  // Scoped reload when Contributions tax year steps (1 IPC!).
  useEffect(() => {
    if (!bookStatus.unlocked || screen !== "contributions") {
      return;
    }
    if (lastFetchedContribYearRef.current === effectiveContributionYear) {
      return;
    }
    void refreshContributions({ year: effectiveContributionYear, includeDeps: false });
  }, [bookStatus.unlocked, screen, effectiveContributionYear, refreshContributions]);

  // Idle auto-lock timer (`SPEC.md` sec 5, `PLAN.md` Task 7 Step 4, M2):
  // Record activity timestamps with zero clearTimeout/setTimeout churn on mousemove/keydown.
  useEffect(() => {
    if (!bookStatus.unlocked) {
      if (idleTimerRef.current !== null) {
        window.clearTimeout(idleTimerRef.current);
        idleTimerRef.current = null;
      }
      return;
    }

    const minutes = bookStatus.idle_minutes > 0 ? bookStatus.idle_minutes : 5;
    const timeoutMs = minutes * 60 * 1000;
    let lastActivity = Date.now();

    const scheduleCheck = (delayMs: number) => {
      if (idleTimerRef.current !== null) {
        window.clearTimeout(idleTimerRef.current);
      }
      idleTimerRef.current = window.setTimeout(() => {
        const elapsed = Date.now() - lastActivity;
        if (elapsed >= timeoutMs) {
          idleTimerRef.current = null;
          void performLock("idle");
        } else {
          scheduleCheck(timeoutMs - elapsed);
        }
      }, Math.max(1, delayMs));
    };

    const recordActivity = () => {
      lastActivity = Date.now();
    };

    const events = ["mousemove", "mousedown", "keydown", "touchstart", "focus"] as const;
    events.forEach((ev) => window.addEventListener(ev, recordActivity, { passive: true }));
    scheduleCheck(timeoutMs);

    return () => {
      events.forEach((ev) => window.removeEventListener(ev, recordActivity));
      if (idleTimerRef.current !== null) {
        window.clearTimeout(idleTimerRef.current);
        idleTimerRef.current = null;
      }
    };
  }, [bookStatus.unlocked, bookStatus.idle_minutes, performLock]);

  // Mobile background/app-switcher lock (`SPEC.md` sec 5, `PLAN.md` Task 12 Step 4):
  // leaving the foreground or losing window focus immediately locks, wipes secrets/token,
  // and masks the window synchronously.
  useEffect(() => {
    if (!bookStatus.unlocked || !bookStatus.is_mobile) {
      return;
    }
    const handleVisibilityChange = () => {
      if (document.hidden) {
        void performLock("background");
      }
    };
    const handlePageHide = () => {
      void performLock("background");
    };
    const handleWindowBlur = () => {
      void performLock("background");
    };
    document.addEventListener("visibilitychange", handleVisibilityChange);
    window.addEventListener("pagehide", handlePageHide);
    window.addEventListener("blur", handleWindowBlur);
    return () => {
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      window.removeEventListener("pagehide", handlePageHide);
      window.removeEventListener("blur", handleWindowBlur);
    };
  }, [bookStatus.unlocked, bookStatus.is_mobile, performLock]);

  // Native Tauri force-lock event (`apps/mobile/src/lib.rs` & `platform.rs`):
  // whenever the native shell locks on resign-active / focus-loss, synchronously purge
  // WebView memory and mount the solid privacy curtain.
  useEffect(() => {
    if (
      !bookStatus.unlocked ||
      typeof window === "undefined" ||
      !("__TAURI_INTERNALS__" in window)
    ) {
      return;
    }
    let cancelled = false;
    let unlisten: (() => void) | null = null;
    void listen("caishen://force-lock", () => {
      if (!cancelled) {
        void performLock("background");
      }
    })
      .then((fn) => {
        if (cancelled) {
          fn();
        } else {
          unlisten = fn;
        }
      })
      .catch(() => {
        // Ignore event subscription error outside full Tauri runtime.
      });
    return () => {
      cancelled = true;
      if (unlisten) {
        unlisten();
        unlisten = null;
      }
    };
  }, [bookStatus.unlocked, performLock]);

  const reportingCurrency = bookStatus.reporting_currency || "USD";
  const reportingScale =
    bookStatus.reporting_scale ?? defaultCurrencyScale(reportingCurrency);
  const today = reviewData.today || bookStatus.today || "";

  const selectedRow = useMemo<AccountRowDto | null>(() => {
    if (selectedRowId === null) {
      return null;
    }
    return (
      accountsView.rows.find((r) => r.id === selectedRowId) ??
      reviewData.rows.find((r) => r.id === selectedRowId) ??
      investmentsView.rows.find((r) => r.account.id === selectedRowId)?.account ??
      retirementView.rows.find((r) => r.account.id === selectedRowId)?.account ??
      loansView.rows.find((r) => r.account.id === selectedRowId)?.account ??
      cardsView.rows.find((r) => r.account.id === selectedRowId)?.account ??
      cashView.rows.find((r) => r.account.id === selectedRowId)?.account ??
      null
    );
  }, [
    selectedRowId,
    accountsView.rows,
    reviewData.rows,
    investmentsView.rows,
    retirementView.rows,
    loansView.rows,
    cardsView.rows,
    cashView.rows,
  ]);

  const handleSelectRow = useCallback((row: AccountRowDto) => {
    setSelectedRowId(row.id);
    if (!loadedAreasRef.current.has("register-meta")) {
      void refreshRegisterMeta();
    }
  }, [refreshRegisterMeta]);

  const handleOpenCustomColumns = useCallback(() => {
    setCustomColumnsOpen(true);
    if (needsLoad("register-meta")) {
      void refreshRegisterMeta();
    }
  }, [needsLoad, refreshRegisterMeta]);

  const handleOpenAttachments = useCallback((row: AccountRowDto) => {
    setAttachmentTarget({
      recordTable: "account",
      recordId: row.id,
      recordLabel: row.name,
    });
  }, []);

  const handleSearchHitSelect = useCallback(
    (hit: SearchHitDto) => {
      if (hit.table === "account") {
        setRegisterTab("all");
        setHighlightedRowId(hit.record_id);
        setSelectedRowId(hit.record_id);
        navigateToScreen("register");
      } else if (hit.table === "person") {
        setFilter((prev) => ({ ...prev, person_id: hit.record_id }));
        navigateToScreen("register");
      }
    },
    [navigateToScreen],
  );

  const handleChangeBudgetMonth = useCallback((y: number, m: number) => {
    setBudgetMonth({ year: y, month: m });
  }, []);

  const isMobile = Boolean(bookStatus.is_mobile);
  const bookMode = bookStatus.mode ?? (isMobile ? "hosted" : "embedded");
  const schemaMismatch = bookStatus.schema_mismatch ?? null;
  const isReadOnlyMismatch = schemaMismatch !== null;

  const handleRetryDisconnected = useCallback(async () => {
    const gen = sessionGenRef.current;
    try {
      const status = await client.bookStatus();
      if (sessionGenRef.current !== gen) {
        return;
      }
      setBookStatus(status);
      if (status.host_url) {
        setLastHostUrl(status.host_url);
      }
      if (status.unlocked && !status.disconnected) {
        unlockedInitGenRef.current = -1;
      }
    } catch (err) {
      if (sessionGenRef.current !== gen) {
        return;
      }
      const ipcErr = normalizeIpcError(err);
      if (ipcErr.code === "disconnected") {
        setBookStatus((prev) => ({ ...prev, unlocked: false, disconnected: true }));
      }
    }
  }, [client]);

  if (lockCurtain) {
    return (
      <LockCurtain
        reason={lockCurtain.reason}
        idleMinutes={bookStatus.idle_minutes || 5}
        isMobile={isMobile}
        onProceedToUnlock={() => setLockCurtain(null)}
      />
    );
  }

  if (bookStatus.disconnected) {
    return (
      <>
        <DisconnectedScreen
          hostUrl={bookStatus.host_url ?? lastHostUrl}
          settings={settings}
          onUpdateSettings={onUpdateSettings}
          onOpenSettings={() => setSettingsOpen(true)}
          onOpenAbout={() => setAboutOpen(true)}
          onRetry={handleRetryDisconnected}
          onChangeHost={async () => {
            sessionGenRef.current += 1;
            purgeBookMemory();
            setBookStatus((prev) => ({
              ...prev,
              unlocked: false,
              disconnected: false,
            }));
            try {
              await client.lockBook();
            } catch {
              // Proceed to unlock/connect screen cleanly.
            }
          }}
        />
        {settingsOpen && (
          <SettingsModal
            open={settingsOpen}
            settings={settings}
            onUpdateSettings={onUpdateSettings}
            onClose={() => setSettingsOpen(false)}
          />
        )}
        {aboutOpen && (
          <AboutModal
            open={aboutOpen}
            client={client}
            onClose={() => setAboutOpen(false)}
          />
        )}
      </>
    );
  }

  if (!bookStatus.unlocked) {
    return (
      <>
        <UnlockScreen
          client={client}
          initialPath={lastPath}
          initialHostUrl={bookStatus.host_url ?? lastHostUrl}
          isMobile={isMobile}
          keychainHasToken={Boolean(bookStatus.keychain_has_token)}
          settings={settings}
          onUpdateSettings={onUpdateSettings}
          onOpenSettings={() => setSettingsOpen(true)}
          onOpenAbout={() => setAboutOpen(true)}
          onKeychainCleared={() => {
            setBookStatus((prev) => ({ ...prev, keychain_has_token: false }));
          }}
          onUnlocked={(status) => {
            sessionGenRef.current += 1;
            resetFetchTracking();
            setBookStatus(status);
            if (status.path) {
              setLastPath(status.path);
            }
            if (status.host_url) {
              setLastHostUrl(status.host_url);
            }
            screenRef.current = "needs-review";
            setScreen("needs-review");
          }}
        />
        {settingsOpen && (
          <SettingsModal
            open={settingsOpen}
            settings={settings}
            onUpdateSettings={onUpdateSettings}
            onClose={() => setSettingsOpen(false)}
          />
        )}
        {aboutOpen && (
          <AboutModal
            open={aboutOpen}
            client={client}
            onClose={() => setAboutOpen(false)}
          />
        )}
      </>
    );
  }

  return (
    <div
      className={`app-shell ${isMobile ? "app-shell--mobile" : ""}`}
      data-mode={bookMode}
      data-mobile={isMobile ? "true" : "false"}
    >
      <aside className="sidebar">
        <div className="brand-block">
          <div className="brand-lockup">
            <img
              src={caishenIconUrl}
              alt=""
              aria-hidden="true"
              width={28}
              height={28}
              className="brand-emblem"
            />
            <div className="brand-copy">
              <h1 className="brand-title">{t("app-name")}</h1>
              <p className="brand-tagline">{t("app-tagline")}</p>
            </div>
          </div>
        </div>

        <nav className="nav-list" aria-label={t("app-name")}>
          <button
            type="button"
            className="nav-item"
            aria-current={screen === "needs-review" ? "page" : undefined}
            onClick={() => navigateToScreen("needs-review")}
          >
            <span>{t("nav-needs-review")}</span>
            <span className="nav-count-pill">{reviewData.rows.length}</span>
          </button>

          <button
            type="button"
            className="nav-item"
            aria-current={screen === "agenda" ? "page" : undefined}
            onClick={() => navigateToScreen("agenda")}
          >
            <span>{t("nav-agenda")}</span>
            <span className="nav-count-pill">{agendaView.items.length}</span>
          </button>

          <button
            type="button"
            className="nav-item"
            aria-current={screen === "register" ? "page" : undefined}
            onClick={() => navigateToScreen("register")}
          >
            <span>{t("nav-register")}</span>
            <span className="nav-count-pill">{accountsView.rows.length}</span>
          </button>

          <button
            type="button"
            className="nav-item"
            aria-current={screen === "net-worth" ? "page" : undefined}
            onClick={() => navigateToScreen("net-worth")}
          >
            <span>{t("nav-net-worth")}</span>
            <span className="nav-count-pill">{netWorthOverview.snapshots.length}</span>
          </button>

          <button
            type="button"
            className="nav-item"
            aria-current={screen === "investments" ? "page" : undefined}
            onClick={() => navigateToScreen("investments")}
          >
            <span>{t("nav-investments")}</span>
            <span className="nav-count-pill">{investmentsView.rows.length}</span>
          </button>

          <button
            type="button"
            className="nav-item"
            aria-current={screen === "retirement" ? "page" : undefined}
            onClick={() => navigateToScreen("retirement")}
          >
            <span>{t("nav-retirement")}</span>
            <span className="nav-count-pill">{retirementView.rows.length}</span>
          </button>

          <button
            type="button"
            className="nav-item"
            aria-current={screen === "loans-property" ? "page" : undefined}
            onClick={() => navigateToScreen("loans-property")}
          >
            <span>{t("nav-loans-property")}</span>
            <span className="nav-count-pill">
              {loansView.rows.length + propertiesView.rows.length}
            </span>
          </button>

          <button
            type="button"
            className="nav-item"
            aria-current={screen === "insurance-vehicles" ? "page" : undefined}
            onClick={() => navigateToScreen("insurance-vehicles")}
          >
            <span>{t("nav-insurance-vehicles")}</span>
            <span className="nav-count-pill">{policies.length + vehicles.length}</span>
          </button>

          <button
            type="button"
            className="nav-item"
            aria-current={screen === "cards-cash" ? "page" : undefined}
            onClick={() => navigateToScreen("cards-cash")}
          >
            <span>{t("nav-cards-cash")}</span>
            <span className="nav-count-pill">
              {cardsView.rows.length + cashView.rows.length}
            </span>
          </button>

          <button
            type="button"
            className="nav-item"
            aria-current={screen === "budget" ? "page" : undefined}
            onClick={() => navigateToScreen("budget")}
          >
            <span>{t("nav-budget")}</span>
            <span className="nav-count-pill">{budgetView.lines.length}</span>
          </button>

          <button
            type="button"
            className="nav-item"
            aria-current={screen === "contributions" ? "page" : undefined}
            onClick={() => navigateToScreen("contributions")}
          >
            <span>{t("nav-contributions")}</span>
            <span className="nav-count-pill">{contributionsOverview.entries.length}</span>
          </button>

          <button
            type="button"
            className="nav-item"
            aria-current={screen === "tax" ? "page" : undefined}
            onClick={() => navigateToScreen("tax")}
          >
            <span>{t("nav-tax")}</span>
            <span className="nav-count-pill">{taxYears.length}</span>
          </button>

          <button
            type="button"
            className="nav-item"
            aria-current={screen === "loyalty" ? "page" : undefined}
            onClick={() => navigateToScreen("loyalty")}
          >
            <span>{t("nav-loyalty")}</span>
            <span className="nav-count-pill">{loyaltyPrograms.length}</span>
          </button>

          <button
            type="button"
            className="nav-item"
            aria-current={screen === "identity" ? "page" : undefined}
            onClick={() => navigateToScreen("identity")}
          >
            <span>{t("nav-identity")}</span>
            <span className="nav-count-pill">
              {identityDocuments.length + latestCreditScores.length}
            </span>
          </button>

          <button
            type="button"
            className="nav-item"
            aria-current={screen === "backup-export" ? "page" : undefined}
            onClick={() => navigateToScreen("backup-export")}
          >
            <span>{t("nav-backup-export")}</span>
          </button>
        </nav>

        <div className="sidebar-section">
          <button
            type="button"
            disabled={isReadOnlyMismatch}
            onClick={() => setAddPersonOpen(true)}
          >
            {t("nav-add-person")}
          </button>
          <button
            type="button"
            disabled={isReadOnlyMismatch}
            onClick={() => setAddAccountOpen(true)}
          >
            {t("nav-add-account")}
          </button>
        </div>

        <div className="sidebar-section">
          {bookMode === "hosted" && bookStatus.host_url ? (
            <div className="sidebar-meta" data-testid="book-status-hosted">
              {t("book-status-hosted", { url: bookStatus.host_url })}
            </div>
          ) : bookStatus.path ? (
            <div className="sidebar-meta">
              {t("book-status-unlocked", { path: bookStatus.path })}
            </div>
          ) : null}
          {today && bookStatus.time_zone && (
            <div className="sidebar-meta">
              {t("book-status-today", {
                date: formatDate(today),
                timeZone: bookStatus.time_zone,
              })}
            </div>
          )}
          <div className="sidebar-meta">
            {t("book-status-reporting", { currency: reportingCurrency })}
          </div>
          <div className="sidebar-meta">
            {t("book-status-idle", { minutes: bookStatus.idle_minutes || 5 })}
          </div>
        </div>

        <div className="sidebar-footer">
          <button
            type="button"
            data-testid="sidebar-about-btn"
            onClick={() => setAboutOpen(true)}
          >
            {t("nav-about")}
          </button>
          <button
            type="button"
            className="btn-danger"
            onClick={() => void performLock("manual")}
          >
            {t("nav-lock")}
          </button>
        </div>
      </aside>

      <div className="main-pane">
        <header className="topbar">
          <SearchBar
            client={client}
            lockEpoch={lockEpoch}
            onSelectHit={handleSearchHitSelect}
            onLockedError={handleLockedError}
          />
          <div className="topbar-actions">
            <QuickAppearanceBar
              settings={settings}
              onUpdateSettings={onUpdateSettings}
              onOpenFullSettings={() => setSettingsOpen(true)}
              leadingAction={
                <button
                  type="button"
                  className="utility-standalone-btn"
                  onClick={() => void handleManualRefresh()}
                >
                  <svg
                    className="utility-icon"
                    width="14"
                    height="14"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <path d="M21 12a9 9 0 1 1-2.64-6.36" />
                    <polyline points="21 3 21 9 15 9" />
                  </svg>
                  <span>{t("nav-refresh")}</span>
                </button>
              }
            />
          </div>
        </header>

        <main className="content-area">
          {schemaMismatch && (
            <div
              className="banner banner--error"
              role="alert"
              data-testid="schema-mismatch-banner"
            >
              <span>
                {schemaMismatch.upgrade_side === "client"
                  ? t("schema-mismatch-banner-client", {
                      clientVersion: schemaMismatch.client_version,
                      bookVersion: schemaMismatch.book_version,
                    })
                  : t("schema-mismatch-banner-server", {
                      clientVersion: schemaMismatch.client_version,
                      bookVersion: schemaMismatch.book_version,
                    })}
              </span>
            </div>
          )}

          {globalError && (
            <div className="banner banner--error" role="alert">
              <span>{globalError}</span>
              <button
                type="button"
                className="btn-sm btn-subtle"
                onClick={() => setGlobalError(null)}
              >
                {t("settings-close")}
              </button>
            </div>
          )}

          {screen === "needs-review" ? (
            <NeedsReviewScreen
              client={client}
              data={reviewData}
              reportingCurrency={reportingCurrency}
              reportingScale={reportingScale}
              readOnly={isReadOnlyMismatch}
              onDataUpdated={handleActiveScreenMutation}
              onLockedError={handleLockedError}
              onSelectRow={handleSelectRow}
            />
          ) : screen === "agenda" ? (
            <AgendaScreen
              client={client}
              view={agendaView}
              people={people}
              lastNotificationSync={lastNotificationSync}
              onNotificationSynced={setLastNotificationSync}
              reportingCurrency={reportingCurrency}
              reportingScale={reportingScale}
              onDataUpdated={handleAgendaDataUpdated}
              onLockedError={handleLockedError}
            />
          ) : screen === "net-worth" ? (
            <NetWorthScreen
              client={client}
              overview={netWorthOverview}
              people={people}
              filter={netWorthFilter}
              onFilterChange={setNetWorthFilter}
              reportingCurrency={reportingCurrency}
              reportingScale={reportingScale}
              onDataUpdated={handleActiveScreenMutation}
              onLockedError={handleLockedError}
            />
          ) : screen === "investments" ? (
            <InvestmentsQuotesScreen
              client={client}
              view={investmentsView}
              currencies={currencies}
              quotes={quotes}
              today={today}
              reportingCurrency={reportingCurrency}
              reportingScale={reportingScale}
              onDataUpdated={handleActiveScreenMutation}
              onLockedError={handleLockedError}
              onSelectRow={handleSelectRow}
            />
          ) : screen === "retirement" ? (
            <RetirementEducationScreen
              client={client}
              view={retirementView}
              people={people}
              subtypes={subtypes}
              benefits={benefits}
              lockEpoch={lockEpoch}
              reportingCurrency={reportingCurrency}
              reportingScale={reportingScale}
              onDataUpdated={handleActiveScreenMutation}
              onLockedError={handleLockedError}
              onSelectRow={handleSelectRow}
            />
          ) : screen === "loans-property" ? (
            <LoansPropertyScreen
              client={client}
              loansView={loansView}
              propertiesView={propertiesView}
              people={people}
              policies={policies}
              today={today}
              reportingCurrency={reportingCurrency}
              reportingScale={reportingScale}
              onDataUpdated={handleActiveScreenMutation}
              onLockedError={handleLockedError}
              onSelectRow={handleSelectRow}
            />
          ) : screen === "insurance-vehicles" ? (
            <InsuranceVehiclesScreen
              client={client}
              policies={policies}
              vehicles={vehicles}
              people={people}
              accounts={accountsView.rows}
              properties={propertiesView.rows}
              today={today}
              lockEpoch={lockEpoch}
              reportingCurrency={reportingCurrency}
              reportingScale={reportingScale}
              onDataUpdated={handleActiveScreenMutation}
              onLockedError={handleLockedError}
            />
          ) : screen === "cards-cash" ? (
            <CardsCashExtrasScreen
              client={client}
              cardsView={cardsView}
              cashView={cashView}
              allAccounts={accountsView.rows}
              people={people}
              today={today}
              lockEpoch={lockEpoch}
              reportingCurrency={reportingCurrency}
              reportingScale={reportingScale}
              onDataUpdated={handleActiveScreenMutation}
              onLockedError={handleLockedError}
              onSelectRow={handleSelectRow}
            />
          ) : screen === "budget" ? (
            <BudgetScreen
              client={client}
              view={budgetView}
              year={effectiveBudgetYm.year}
              month={effectiveBudgetYm.month}
              onChangeMonth={handleChangeBudgetMonth}
              people={people}
              accounts={accountsView.rows}
              properties={propertiesView.rows}
              policies={policies}
              today={today}
              lockEpoch={lockEpoch}
              reportingCurrency={reportingCurrency}
              reportingScale={reportingScale}
              onDataUpdated={handleActiveScreenMutation}
              onLockedError={handleLockedError}
            />
          ) : screen === "contributions" ? (
            <ContributionsScreen
              client={client}
              overview={contributionsOverview}
              taxYear={effectiveContributionYear}
              onChangeTaxYear={setContributionTaxYear}
              people={people}
              accounts={accountsView.rows}
              subtypes={subtypes}
              today={today}
              reportingCurrency={reportingCurrency}
              reportingScale={reportingScale}
              onDataUpdated={handleActiveScreenMutation}
              onLockedError={handleLockedError}
            />
          ) : screen === "tax" ? (
            <TaxScreen
              client={client}
              taxYears={taxYears}
              pinnedLinks={pinnedLinks}
              people={people}
              accounts={accountsView.rows}
              today={today}
              lockEpoch={lockEpoch}
              reportingCurrency={reportingCurrency}
              reportingScale={reportingScale}
              onDataUpdated={handleActiveScreenMutation}
              onLockedError={handleLockedError}
            />
          ) : screen === "loyalty" ? (
            <LoyaltyScreen
              client={client}
              programs={loyaltyPrograms}
              activities={loyaltyActivities}
              people={people}
              accounts={accountsView.rows}
              today={today}
              onDataUpdated={handleActiveScreenMutation}
              onLockedError={handleLockedError}
            />
          ) : screen === "identity" ? (
            <IdentityScoresScreen
              client={client}
              documents={identityDocuments}
              creditScores={creditScores}
              latestCreditScores={latestCreditScores}
              people={people}
              today={today}
              lockEpoch={lockEpoch}
              onDataUpdated={handleActiveScreenMutation}
              onLockedError={handleLockedError}
            />
          ) : screen === "backup-export" ? (
            <BackupExportScreen
              client={client}
              exportable={exportableRegisters}
              mode={bookMode}
              readOnly={isReadOnlyMismatch}
              lockEpoch={lockEpoch}
              sessionGenRef={sessionGenRef}
              onLockedError={handleLockedError}
            />
          ) : (
            <RegisterGrid
              client={client}
              registerTab={registerTab}
              onRegisterTabChange={setRegisterTab}
              view={accountsView}
              people={people}
              filter={filter}
              onFilterChange={setFilter}
              today={today}
              reportingCurrency={reportingCurrency}
              reportingScale={reportingScale}
              density={settings.density}
              savedLayout={settings.register_layouts[`register:${registerTab}`]}
              onSaveLayout={onSaveRegisterLayout}
              onDataUpdated={handleActiveScreenMutation}
              onBalanceSaved={handleRegisterBalanceSaved}
              onUndoApplied={handleRegisterUndoApplied}
              onCustomValueSaved={handleRegisterCustomValueSaved}
              onLockedError={handleLockedError}
              onSelectRow={handleSelectRow}
              highlightedRowId={highlightedRowId}
              customColumnDefs={customColumnDefs}
              customColumnValues={customColumnValues}
              attachmentsMeta={accountAttachmentsMeta}
              readOnly={isReadOnlyMismatch}
              isMobile={isMobile}
              onOpenCustomColumns={handleOpenCustomColumns}
              onOpenAttachments={handleOpenAttachments}
            />
          )}
        </main>
      </div>

      {selectedRow && (
        <RowDetailDrawer
          client={client}
          row={selectedRow}
          lockEpoch={lockEpoch}
          attachmentCount={
            accountAttachmentsMeta.filter(
              (att) => att.record_table === "account" && att.record_id === selectedRow.id,
            ).length
          }
          onOpenAttachments={(row) => {
            setSelectedRowId(null);
            setAttachmentTarget({
              recordTable: "account",
              recordId: row.id,
              recordLabel: row.name,
            });
          }}
          onClose={() => setSelectedRowId(null)}
          onLockedError={handleLockedError}
        />
      )}

      {customColumnsOpen && (
        <CustomColumnsModal
          open={customColumnsOpen}
          client={client}
          definitions={customColumnDefs}
          onClose={() => setCustomColumnsOpen(false)}
          onDataUpdated={handleCustomColumnsUpdated}
          onLockedError={handleLockedError}
        />
      )}

      {attachmentTarget && (
        <AttachmentsDrawer
          client={client}
          target={attachmentTarget}
          lockEpoch={lockEpoch}
          sessionGenRef={sessionGenRef}
          onClose={() => setAttachmentTarget(null)}
          onDataUpdated={handleAttachmentsUpdated}
          onLockedError={handleLockedError}
        />
      )}

      {settingsOpen && (
        <SettingsModal
          open={settingsOpen}
          settings={settings}
          onUpdateSettings={onUpdateSettings}
          onClose={() => setSettingsOpen(false)}
        />
      )}

      {aboutOpen && (
        <AboutModal
          open={aboutOpen}
          client={client}
          onClose={() => setAboutOpen(false)}
        />
      )}

      {addPersonOpen && (
        <AddPersonDialog
          open={addPersonOpen}
          client={client}
          onClose={() => setAddPersonOpen(false)}
          onCreated={() => {
            void handleCoreEntityCreated();
          }}
          onLockedError={handleLockedError}
        />
      )}

      {addAccountOpen && (
        <AddAccountDialog
          open={addAccountOpen}
          client={client}
          people={people}
          currencies={currencies}
          subtypes={subtypes}
          defaultCurrency={reportingCurrency}
          onClose={() => setAddAccountOpen(false)}
          onCreated={() => {
            void handleCoreEntityCreated();
          }}
          onLockedError={handleLockedError}
        />
      )}
    </div>
  );
}

export interface AppProps {
  client?: CaiShenClient;
}

export function App({ client = defaultClient }: AppProps) {
  const [settings, setSettings] = useState<DeviceSettingsDto>(DEFAULT_SETTINGS);
  const [localeReady, setLocaleReady] = useState<string>("en");
  const settingsRef = useRef<DeviceSettingsDto>(DEFAULT_SETTINGS);
  const pendingLayoutSaveRef = useRef<{
    timer: number;
    settings: DeviceSettingsDto;
  } | null>(null);

  const flushPendingSettingsSave = useCallback(() => {
    const pending = pendingLayoutSaveRef.current;
    if (!pending) {
      return;
    }
    window.clearTimeout(pending.timer);
    pendingLayoutSaveRef.current = null;
    void client.saveDeviceSettings(pending.settings).catch(() => {
      // Settings apply live in DOM even if persistence fails in an isolated test.
    });
  }, [client]);

  useEffect(() => {
    return () => {
      flushPendingSettingsSave();
    };
  }, [flushPendingSettingsSave]);

  useEffect(() => {
    let cancelled = false;
    void client
      .getDeviceSettings()
      .then((loaded) => {
        if (cancelled) {
          return;
        }
        const normalized: DeviceSettingsDto = {
          theme: normalizeThemeId(loaded.theme),
          language: normalizeLanguagePreference(loaded.language),
          high_contrast: Boolean(loaded.high_contrast),
          reduced_motion: Boolean(loaded.reduced_motion),
          density: normalizeDensity(loaded.density),
          register_layouts: loaded.register_layouts ?? {},
        };
        settingsRef.current = normalized;
        setSettings(normalized);
        setLocaleReady(resolveLocale(normalized.language));
        applyVisualPreferences({
          theme: normalized.theme,
          highContrast: normalized.high_contrast,
          reducedMotion: normalized.reduced_motion,
          density: normalized.density,
        });
      })
      .catch(() => {
        applyVisualPreferences({
          theme: DEFAULT_SETTINGS.theme,
          highContrast: DEFAULT_SETTINGS.high_contrast,
          reducedMotion: DEFAULT_SETTINGS.reduced_motion,
          density: DEFAULT_SETTINGS.density,
        });
      });

    return () => {
      cancelled = true;
    };
  }, [client]);

  const handleUpdateSettings = useCallback(
    (next: DeviceSettingsDto) => {
      const normalized: DeviceSettingsDto = {
        theme: normalizeThemeId(next.theme),
        language: normalizeLanguagePreference(next.language),
        high_contrast: Boolean(next.high_contrast),
        reduced_motion: Boolean(next.reduced_motion),
        density: normalizeDensity(next.density),
        register_layouts: next.register_layouts ?? {},
      };
      const prev = settingsRef.current;
      const visualChanged =
        normalized.theme !== prev.theme ||
        normalized.high_contrast !== prev.high_contrast ||
        normalized.reduced_motion !== prev.reduced_motion ||
        normalized.density !== prev.density;
      const languageChanged = normalized.language !== prev.language;

      settingsRef.current = normalized;
      setSettings(normalized);

      if (languageChanged) {
        setLocaleReady(resolveLocale(normalized.language));
      }
      if (visualChanged) {
        applyVisualPreferences({
          theme: normalized.theme,
          highContrast: normalized.high_contrast,
          reducedMotion: normalized.reduced_motion,
          density: normalized.density,
        });
      }

      if (visualChanged || languageChanged) {
        if (pendingLayoutSaveRef.current) {
          window.clearTimeout(pendingLayoutSaveRef.current.timer);
          pendingLayoutSaveRef.current = null;
        }
        void client.saveDeviceSettings(normalized).catch(() => {
          // Settings apply live in DOM even if persistence fails in an isolated test.
        });
      } else {
        if (pendingLayoutSaveRef.current) {
          window.clearTimeout(pendingLayoutSaveRef.current.timer);
        }
        const timer = window.setTimeout(() => {
          pendingLayoutSaveRef.current = null;
          void client.saveDeviceSettings(normalized).catch(() => {
            // Settings apply live in DOM even if persistence fails in an isolated test.
          });
        }, 300);
        pendingLayoutSaveRef.current = { timer, settings: normalized };
      }
    },
    [client],
  );

  const handleSaveRegisterLayout = useCallback(
    (registerKey: string, layout: RegisterLayoutDto) => {
      const current = settingsRef.current;
      handleUpdateSettings({
        ...current,
        register_layouts: {
          ...current.register_layouts,
          [registerKey]: layout,
        },
      });
    },
    [handleUpdateSettings],
  );

  return (
    <I18nProvider initialLocale={localeReady}>
      <SettingsLocaleSync language={settings.language} />
      <AppInner
        client={client}
        settings={settings}
        onUpdateSettings={handleUpdateSettings}
        onSaveRegisterLayout={handleSaveRegisterLayout}
        onFlushSettingsSave={flushPendingSettingsSave}
      />
    </I18nProvider>
  );
}

function SettingsLocaleSync({ language }: { language: string }) {
  const { locale, setLocale } = useI18n();
  useEffect(() => {
    const resolved = resolveLocale(language);
    if (resolved !== locale) {
      setLocale(resolved);
    }
  }, [language, locale, setLocale]);
  return null;
}

export default App;
