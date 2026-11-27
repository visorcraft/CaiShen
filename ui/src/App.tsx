import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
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
  SearchHitDto,
  TaxYearDto,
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
import { SettingsModal } from "./components/SettingsModal";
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

interface AppInnerProps {
  client: CaiShenClient;
  settings: DeviceSettingsDto;
  onUpdateSettings: (next: DeviceSettingsDto) => void;
}

function AppInner({ client, settings, onUpdateSettings }: AppInnerProps) {
  const { t, formatDate, formatError } = useI18n();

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

  const effectiveFilter = useMemo<RegisterFilterDto>(() => {
    const tabSpec = REGISTER_TABS.find((tb) => tb.id === registerTab);
    return {
      ...filter,
      kinds: tabSpec?.kinds ? [...tabSpec.kinds] : null,
    };
  }, [filter, registerTab]);

  const purgeBookMemory = useCallback(() => {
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
  }, []);

  const performLock = useCallback(
    async (reason: "idle" | "manual" | "background") => {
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
    [client, purgeBookMemory],
  );

  const handleLockedError = useCallback(() => {
    void performLock("manual");
  }, [performLock]);

  const refreshBookData = useCallback(async () => {
    const gen = sessionGenRef.current;
    const notifLabels = buildAgendaNotificationLabels(t);
    try {
      const [
        status,
        peopleList,
        review,
        accounts,
        investments,
        currencyList,
        quoteList,
        retirement,
        subtypeList,
        benefitsList,
        loans,
        properties,
        netWorth,
        policyList,
        vehicleList,
        cards,
        cashAccounts,
        budget,
        contributions,
        taxYearList,
        pinnedLinkList,
        loyaltyProgramList,
        loyaltyActivityList,
        identityDocList,
        creditScoreList,
        latestScoreList,
        agendaData,
        notifSync,
        customDefsList,
        accountCustomVals,
        accountAttMetaList,
        exportableRegs,
      ] = await Promise.all([
        client.bookStatus(),
        client.listPeople(),
        client.needsReview(),
        client.listAccounts(effectiveFilter),
        client.listInvestments(),
        client.listCurrencies(),
        client.listQuotes(),
        client.listRetirementAndEducation(),
        client.listAccountSubtypes(),
        client.listBenefitsRecords(),
        client.listLoans(),
        client.listProperties(),
        client.netWorthOverview(netWorthFilter),
        client.listPolicies(),
        client.listVehicles(),
        client.listCards(),
        client.listCashAccounts(),
        client.getBudgetView(effectiveBudgetYm.year, effectiveBudgetYm.month),
        client.getContributionsOverview(effectiveContributionYear),
        client.listTaxYears(),
        client.listPinnedLinks(),
        client.listLoyaltyPrograms(),
        client.listLoyaltyActivities(),
        client.listIdentityDocuments(),
        client.listCreditScores(),
        client.listLatestCreditScores(),
        client.getAgenda(),
        client.syncAgendaNotifications(null, notifLabels),
        client.listCustomColumnDefs(),
        client.listCustomColumnValues("account"),
        client.listAttachmentsMeta("account"),
        client.listExportableRegisters(),
      ]);
      if (sessionGenRef.current !== gen) {
        return;
      }
      if (!status.unlocked || status.disconnected) {
        sessionGenRef.current += 1;
        purgeBookMemory();
        setBookStatus(status);
        return;
      }
      setBookStatus(status);
      if (status.path) {
        setLastPath(status.path);
      }
      if (status.host_url) {
        setLastHostUrl(status.host_url);
      }
      setPeople(peopleList);
      setReviewData(review);
      setAccountsView(accounts);
      setInvestmentsView(investments);
      setCurrencies(currencyList);
      setQuotes(quoteList);
      setRetirementView(retirement);
      setSubtypes(subtypeList);
      setBenefits(benefitsList);
      setLoansView(loans);
      setPropertiesView(properties);
      setNetWorthOverview(netWorth);
      setPolicies(policyList);
      setVehicles(vehicleList);
      setCardsView(cards);
      setCashView(cashAccounts);
      setBudgetView(budget);
      setContributionsOverview(contributions);
      setTaxYears(taxYearList);
      setPinnedLinks(pinnedLinkList);
      setLoyaltyPrograms(loyaltyProgramList);
      setLoyaltyActivities(loyaltyActivityList);
      setIdentityDocuments(identityDocList);
      setCreditScores(creditScoreList);
      setLatestCreditScores(latestScoreList);
      setAgendaView(agendaData);
      setLastNotificationSync(notifSync);
      setCustomColumnDefs(customDefsList);
      setCustomColumnValues(accountCustomVals);
      setAccountAttachmentsMeta(accountAttMetaList);
      setExportableRegisters(exportableRegs);
      setGlobalError(null);
    } catch (err) {
      if (sessionGenRef.current !== gen) {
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
    }
  }, [
    client,
    effectiveFilter,
    netWorthFilter,
    effectiveBudgetYm.year,
    effectiveBudgetYm.month,
    effectiveContributionYear,
    formatError,
    handleLockedError,
    purgeBookMemory,
    t,
  ]);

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

  // Load book data when unlocked or filter changes.
  useEffect(() => {
    if (!bookStatus.unlocked) {
      return;
    }
    void refreshBookData();
  }, [bookStatus.unlocked, refreshBookData]);

  // Idle auto-lock timer (`SPEC.md` sec 5, `PLAN.md` Task 7 Step 4).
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

    const resetTimer = () => {
      if (idleTimerRef.current !== null) {
        window.clearTimeout(idleTimerRef.current);
      }
      idleTimerRef.current = window.setTimeout(() => {
        void performLock("idle");
      }, timeoutMs);
    };

    const events = ["mousemove", "mousedown", "keydown", "touchstart", "focus"] as const;
    events.forEach((ev) => window.addEventListener(ev, resetTimer, { passive: true }));
    resetTimer();

    return () => {
      events.forEach((ev) => window.removeEventListener(ev, resetTimer));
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

  const handleSaveRegisterLayout = useCallback(
    (registerKey: string, layout: RegisterLayoutDto) => {
      onUpdateSettings({
        ...settings,
        register_layouts: {
          ...settings.register_layouts,
          [registerKey]: layout,
        },
      });
    },
    [onUpdateSettings, settings],
  );

  const handleSearchHitSelect = (hit: SearchHitDto) => {
    if (hit.table === "account") {
      setScreen("register");
      setRegisterTab("all");
      setHighlightedRowId(hit.record_id);
      setSelectedRowId(hit.record_id);
    } else if (hit.table === "person") {
      setScreen("register");
      setFilter((prev) => ({ ...prev, person_id: hit.record_id }));
    }
  };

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
        await refreshBookData();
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
  }, [client, refreshBookData]);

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
        <SettingsModal
          open={settingsOpen}
          settings={settings}
          onUpdateSettings={onUpdateSettings}
          onClose={() => setSettingsOpen(false)}
        />
        <AboutModal
          open={aboutOpen}
          client={client}
          onClose={() => setAboutOpen(false)}
        />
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
            setBookStatus(status);
            if (status.path) {
              setLastPath(status.path);
            }
            if (status.host_url) {
              setLastHostUrl(status.host_url);
            }
            setScreen("needs-review");
          }}
        />
        <SettingsModal
          open={settingsOpen}
          settings={settings}
          onUpdateSettings={onUpdateSettings}
          onClose={() => setSettingsOpen(false)}
        />
        <AboutModal
          open={aboutOpen}
          client={client}
          onClose={() => setAboutOpen(false)}
        />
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
          <h1 className="brand-title">{t("app-name")}</h1>
          <p className="brand-tagline">{t("app-tagline")}</p>
        </div>

        <nav className="nav-list" aria-label={t("app-name")}>
          <button
            type="button"
            className="nav-item"
            aria-current={screen === "needs-review" ? "page" : undefined}
            onClick={() => setScreen("needs-review")}
          >
            <span>{t("nav-needs-review")}</span>
            <span className="nav-count-pill">{reviewData.rows.length}</span>
          </button>

          <button
            type="button"
            className="nav-item"
            aria-current={screen === "agenda" ? "page" : undefined}
            onClick={() => setScreen("agenda")}
          >
            <span>{t("nav-agenda")}</span>
            <span className="nav-count-pill">{agendaView.items.length}</span>
          </button>

          <button
            type="button"
            className="nav-item"
            aria-current={screen === "register" ? "page" : undefined}
            onClick={() => setScreen("register")}
          >
            <span>{t("nav-register")}</span>
            <span className="nav-count-pill">{accountsView.rows.length}</span>
          </button>

          <button
            type="button"
            className="nav-item"
            aria-current={screen === "net-worth" ? "page" : undefined}
            onClick={() => setScreen("net-worth")}
          >
            <span>{t("nav-net-worth")}</span>
            <span className="nav-count-pill">{netWorthOverview.snapshots.length}</span>
          </button>

          <button
            type="button"
            className="nav-item"
            aria-current={screen === "investments" ? "page" : undefined}
            onClick={() => setScreen("investments")}
          >
            <span>{t("nav-investments")}</span>
            <span className="nav-count-pill">{investmentsView.rows.length}</span>
          </button>

          <button
            type="button"
            className="nav-item"
            aria-current={screen === "retirement" ? "page" : undefined}
            onClick={() => setScreen("retirement")}
          >
            <span>{t("nav-retirement")}</span>
            <span className="nav-count-pill">{retirementView.rows.length}</span>
          </button>

          <button
            type="button"
            className="nav-item"
            aria-current={screen === "loans-property" ? "page" : undefined}
            onClick={() => setScreen("loans-property")}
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
            onClick={() => setScreen("insurance-vehicles")}
          >
            <span>{t("nav-insurance-vehicles")}</span>
            <span className="nav-count-pill">{policies.length + vehicles.length}</span>
          </button>

          <button
            type="button"
            className="nav-item"
            aria-current={screen === "cards-cash" ? "page" : undefined}
            onClick={() => setScreen("cards-cash")}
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
            onClick={() => setScreen("budget")}
          >
            <span>{t("nav-budget")}</span>
            <span className="nav-count-pill">{budgetView.lines.length}</span>
          </button>

          <button
            type="button"
            className="nav-item"
            aria-current={screen === "contributions" ? "page" : undefined}
            onClick={() => setScreen("contributions")}
          >
            <span>{t("nav-contributions")}</span>
            <span className="nav-count-pill">{contributionsOverview.entries.length}</span>
          </button>

          <button
            type="button"
            className="nav-item"
            aria-current={screen === "tax" ? "page" : undefined}
            onClick={() => setScreen("tax")}
          >
            <span>{t("nav-tax")}</span>
            <span className="nav-count-pill">{taxYears.length}</span>
          </button>

          <button
            type="button"
            className="nav-item"
            aria-current={screen === "loyalty" ? "page" : undefined}
            onClick={() => setScreen("loyalty")}
          >
            <span>{t("nav-loyalty")}</span>
            <span className="nav-count-pill">{loyaltyPrograms.length}</span>
          </button>

          <button
            type="button"
            className="nav-item"
            aria-current={screen === "identity" ? "page" : undefined}
            onClick={() => setScreen("identity")}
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
            onClick={() => setScreen("backup-export")}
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
          <button type="button" onClick={() => setSettingsOpen(true)}>
            {t("nav-settings")}
          </button>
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
            <button type="button" className="btn-sm" onClick={() => void refreshBookData()}>
              {t("nav-refresh")}
            </button>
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
              onDataUpdated={refreshBookData}
              onLockedError={handleLockedError}
              onSelectRow={(row) => setSelectedRowId(row.id)}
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
              onDataUpdated={refreshBookData}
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
              onDataUpdated={refreshBookData}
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
              onDataUpdated={refreshBookData}
              onLockedError={handleLockedError}
              onSelectRow={(row) => setSelectedRowId(row.id)}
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
              onDataUpdated={refreshBookData}
              onLockedError={handleLockedError}
              onSelectRow={(row) => setSelectedRowId(row.id)}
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
              onDataUpdated={refreshBookData}
              onLockedError={handleLockedError}
              onSelectRow={(row) => setSelectedRowId(row.id)}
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
              onDataUpdated={refreshBookData}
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
              onDataUpdated={refreshBookData}
              onLockedError={handleLockedError}
              onSelectRow={(row) => setSelectedRowId(row.id)}
            />
          ) : screen === "budget" ? (
            <BudgetScreen
              client={client}
              view={budgetView}
              year={effectiveBudgetYm.year}
              month={effectiveBudgetYm.month}
              onChangeMonth={(y, m) => setBudgetMonth({ year: y, month: m })}
              people={people}
              accounts={accountsView.rows}
              properties={propertiesView.rows}
              policies={policies}
              today={today}
              lockEpoch={lockEpoch}
              reportingCurrency={reportingCurrency}
              reportingScale={reportingScale}
              onDataUpdated={refreshBookData}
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
              onDataUpdated={refreshBookData}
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
              onDataUpdated={refreshBookData}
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
              onDataUpdated={refreshBookData}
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
              onDataUpdated={refreshBookData}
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
              onSaveLayout={handleSaveRegisterLayout}
              onDataUpdated={refreshBookData}
              onLockedError={handleLockedError}
              onSelectRow={(row) => setSelectedRowId(row.id)}
              highlightedRowId={highlightedRowId}
              customColumnDefs={customColumnDefs}
              customColumnValues={customColumnValues}
              attachmentsMeta={accountAttachmentsMeta}
              readOnly={isReadOnlyMismatch}
              isMobile={isMobile}
              onOpenCustomColumns={() => setCustomColumnsOpen(true)}
              onOpenAttachments={(row) =>
                setAttachmentTarget({
                  recordTable: "account",
                  recordId: row.id,
                  recordLabel: row.name,
                })
              }
            />
          )}
        </main>
      </div>

      <RowDetailDrawer
        client={client}
        row={selectedRow}
        lockEpoch={lockEpoch}
        attachmentCount={
          selectedRow
            ? accountAttachmentsMeta.filter(
                (att) => att.record_table === "account" && att.record_id === selectedRow.id,
              ).length
            : 0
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

      <CustomColumnsModal
        open={customColumnsOpen}
        client={client}
        definitions={customColumnDefs}
        onClose={() => setCustomColumnsOpen(false)}
        onDataUpdated={refreshBookData}
        onLockedError={handleLockedError}
      />

      <AttachmentsDrawer
        client={client}
        target={attachmentTarget}
        lockEpoch={lockEpoch}
        sessionGenRef={sessionGenRef}
        onClose={() => setAttachmentTarget(null)}
        onDataUpdated={refreshBookData}
        onLockedError={handleLockedError}
      />

      <SettingsModal
        open={settingsOpen}
        settings={settings}
        onUpdateSettings={onUpdateSettings}
        onClose={() => setSettingsOpen(false)}
      />

      <AboutModal
        open={aboutOpen}
        client={client}
        onClose={() => setAboutOpen(false)}
      />

      <AddPersonDialog
        open={addPersonOpen}
        client={client}
        onClose={() => setAddPersonOpen(false)}
        onCreated={() => {
          void refreshBookData();
        }}
        onLockedError={handleLockedError}
      />

      <AddAccountDialog
        open={addAccountOpen}
        client={client}
        people={people}
        currencies={currencies}
        subtypes={subtypes}
        defaultCurrency={reportingCurrency}
        onClose={() => setAddAccountOpen(false)}
        onCreated={() => {
          void refreshBookData();
        }}
        onLockedError={handleLockedError}
      />
    </div>
  );
}

export interface AppProps {
  client?: CaiShenClient;
}

export function App({ client = defaultClient }: AppProps) {
  const [settings, setSettings] = useState<DeviceSettingsDto>(DEFAULT_SETTINGS);
  const [localeReady, setLocaleReady] = useState<string>("en");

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
      setSettings(normalized);
      setLocaleReady(resolveLocale(normalized.language));
      applyVisualPreferences({
        theme: normalized.theme,
        highContrast: normalized.high_contrast,
        reducedMotion: normalized.reduced_motion,
        density: normalized.density,
      });
      void client.saveDeviceSettings(normalized).catch(() => {
        // Settings apply live in DOM even if persistence fails in an isolated test.
      });
    },
    [client],
  );

  return (
    <I18nProvider initialLocale={localeReady}>
      <SettingsLocaleSync language={settings.language} />
      <AppInner client={client} settings={settings} onUpdateSettings={handleUpdateSettings} />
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
