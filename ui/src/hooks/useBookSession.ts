import {
  startTransition,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type MutableRefObject,
  type SetStateAction,
} from "react";
import type { AttachmentTarget } from "@/components/AttachmentsDrawer";
import { REGISTER_TABS, type RegisterTabId } from "@/components/RegisterGrid";
import { useI18n } from "@/i18n/I18nProvider";
import { buildAgendaNotificationLabels } from "@/i18n/fieldLabels";
import { defaultCurrencyScale } from "@/i18n/format";
import { normalizeIpcError, type CaiShenClient } from "@/ipc/client";
import type {
  AccountRowDto,
  AccountSubtypeDto,
  AccountsViewDto,
  AgendaViewDto,
  AttachmentMetaDto,
  BenefitsRecordDto,
  BookMode,
  BookStatusDto,
  BudgetViewDto,
  CardsViewDto,
  CashAccountsViewDto,
  ContributionsOverviewDto,
  CreditScoreDto,
  CurrencyDto,
  CustomColumnDefDto,
  CustomColumnValueDto,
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
  RetirementEducationViewDto,
  SaveBalanceResponseDto,
  SchemaMismatchDto,
  SearchHitDto,
  TaxYearDto,
  UndoResponseDto,
  VehicleRowDto,
} from "@/ipc/types";
import {
  ALL_DATA_AREAS,
  EMPTY_AGENDA_VIEW,
  EMPTY_EXPORTABLE,
  EMPTY_NET_WORTH,
  INITIAL_BOOK_STATUS,
  INITIAL_REGISTER_FILTER,
  emptyAccountsView,
  emptyBudgetView,
  emptyCardsView,
  emptyCashView,
  emptyContributionsOverview,
  emptyInvestmentsView,
  emptyLoansView,
  emptyPropertiesView,
  emptyRetirementView,
  emptyReviewData,
  parseYearMonth,
  serializeAccountsBackendFilter,
  serializeNetWorthFilter,
  type ActiveScreen,
  type DataArea,
  type LockReason,
} from "./appDefaults";
import { useIdleLock } from "./useIdleLock";

interface PendingAccountsDep {
  filterKey: string;
  seq: number;
  promise: Promise<AccountsViewDto>;
}

export interface UseBookSessionOptions {
  client: CaiShenClient;
  onFlushSettingsSave: () => void;
}

export interface UseBookSessionResult {
  bookStatus: BookStatusDto;
  lastPath: string | null;
  lastHostUrl: string | null;
  screen: ActiveScreen;
  registerTab: RegisterTabId;
  setRegisterTab: Dispatch<SetStateAction<RegisterTabId>>;
  filter: RegisterFilterDto;
  setFilter: Dispatch<SetStateAction<RegisterFilterDto>>;
  people: PersonDto[];
  reviewData: NeedsReviewDto;
  accountsView: AccountsViewDto;
  investmentsView: InvestmentsViewDto;
  currencies: CurrencyDto[];
  quotes: QuoteDto[];
  retirementView: RetirementEducationViewDto;
  subtypes: AccountSubtypeDto[];
  benefits: BenefitsRecordDto[];
  loansView: LoansViewDto;
  propertiesView: PropertiesViewDto;
  netWorthFilter: NetWorthFilterDto;
  setNetWorthFilter: Dispatch<SetStateAction<NetWorthFilterDto>>;
  netWorthOverview: NetWorthOverviewDto;
  policies: PolicyRowDto[];
  vehicles: VehicleRowDto[];
  cardsView: CardsViewDto;
  cashView: CashAccountsViewDto;
  effectiveBudgetYm: { year: number; month: number };
  budgetView: BudgetViewDto;
  effectiveContributionYear: number;
  setContributionTaxYear: Dispatch<SetStateAction<number | null>>;
  contributionsOverview: ContributionsOverviewDto;
  taxYears: TaxYearDto[];
  pinnedLinks: PinnedLinkDto[];
  loyaltyPrograms: LoyaltyProgramDto[];
  loyaltyActivities: LoyaltyActivityDto[];
  identityDocuments: IdentityDocumentDto[];
  creditScores: CreditScoreDto[];
  latestCreditScores: CreditScoreDto[];
  agendaView: AgendaViewDto;
  lastNotificationSync: NotificationSyncDto | null;
  setLastNotificationSync: Dispatch<SetStateAction<NotificationSyncDto | null>>;
  customColumnDefs: CustomColumnDefDto[];
  customColumnValues: CustomColumnValueDto[];
  accountAttachmentsMeta: AttachmentMetaDto[];
  exportableRegisters: ExportableRegistersDto;
  selectedRow: AccountRowDto | null;
  clearSelectedRow: () => void;
  highlightedRowId: number | null;
  addPersonOpen: boolean;
  setAddPersonOpen: Dispatch<SetStateAction<boolean>>;
  addAccountOpen: boolean;
  setAddAccountOpen: Dispatch<SetStateAction<boolean>>;
  customColumnsOpen: boolean;
  setCustomColumnsOpen: Dispatch<SetStateAction<boolean>>;
  attachmentTarget: AttachmentTarget | null;
  setAttachmentTarget: Dispatch<SetStateAction<AttachmentTarget | null>>;
  lockCurtain: { reason: LockReason } | null;
  dismissLockCurtain: () => void;
  lockEpoch: number;
  sessionGenRef: MutableRefObject<number>;
  globalError: string | null;
  clearGlobalError: () => void;
  reportingCurrency: string;
  reportingScale: number;
  today: string;
  isMobile: boolean;
  bookMode: BookMode;
  schemaMismatch: SchemaMismatchDto | null;
  isReadOnlyMismatch: boolean;
  performLock: (reason: LockReason) => Promise<void>;
  handleLockedError: () => void;
  handleActiveScreenMutation: () => Promise<void>;
  handleAgendaDataUpdated: () => Promise<void>;
  handleManualRefresh: () => Promise<void>;
  handleCoreEntityCreated: () => Promise<void>;
  handleCustomColumnsUpdated: () => Promise<void>;
  handleAttachmentsUpdated: () => Promise<void>;
  handleRegisterBalanceSaved: (res: SaveBalanceResponseDto) => void;
  handleRegisterUndoApplied: (res: UndoResponseDto) => void;
  handleRegisterCustomValueSaved: (
    defId: number,
    recordId: number,
    saved: CustomColumnValueDto | null,
    nextRowVersion: number,
  ) => void;
  navigateToScreen: (nextScreen: ActiveScreen) => void;
  handleSelectRow: (row: AccountRowDto) => void;
  handleOpenCustomColumns: () => void;
  handleOpenAttachments: (row: AccountRowDto) => void;
  handleOpenRowAttachmentsFromDrawer: (row: AccountRowDto) => void;
  handleSearchHitSelect: (hit: SearchHitDto) => void;
  handleChangeBudgetMonth: (year: number, month: number) => void;
  handleRetryDisconnected: () => Promise<void>;
  handleChangeHost: () => Promise<void>;
  handleKeychainCleared: () => void;
  handleBookUnlocked: (status: BookStatusDto) => void;
}

/**
 * Owns unlocked book session state, synchronous lock-curtain purge, disconnect
 * recovery, and scoped per-area refreshers guarded by monotonic session generations
 * and per-area/shared-entity request sequence numbers.
 */
export function useBookSession({
  client,
  onFlushSettingsSave,
}: UseBookSessionOptions): UseBookSessionResult {
  const { t, formatError } = useI18n();
  const tRef = useRef(t);
  tRef.current = t;

  const [bookStatus, setBookStatus] = useState<BookStatusDto>(INITIAL_BOOK_STATUS);
  const [lastPath, setLastPath] = useState<string | null>(null);
  const [lastHostUrl, setLastHostUrl] = useState<string | null>(null);
  const [screen, setScreen] = useState<ActiveScreen>("needs-review");
  const screenRef = useRef<ActiveScreen>(screen);
  screenRef.current = screen;

  const [registerTab, setRegisterTab] = useState<RegisterTabId>("all");
  const [filter, setFilter] = useState<RegisterFilterDto>(INITIAL_REGISTER_FILTER);

  const [people, setPeople] = useState<PersonDto[]>([]);
  const [reviewData, setReviewData] = useState<NeedsReviewDto>(emptyReviewData);
  const [accountsView, setAccountsView] = useState<AccountsViewDto>(emptyAccountsView);
  const [investmentsView, setInvestmentsView] = useState<InvestmentsViewDto>(emptyInvestmentsView);
  const [currencies, setCurrencies] = useState<CurrencyDto[]>([]);
  const [quotes, setQuotes] = useState<QuoteDto[]>([]);
  const [retirementView, setRetirementView] =
    useState<RetirementEducationViewDto>(emptyRetirementView);
  const [subtypes, setSubtypes] = useState<AccountSubtypeDto[]>([]);
  const [benefits, setBenefits] = useState<BenefitsRecordDto[]>([]);
  const [loansView, setLoansView] = useState<LoansViewDto>(emptyLoansView);
  const [propertiesView, setPropertiesView] = useState<PropertiesViewDto>(emptyPropertiesView);
  const [netWorthFilter, setNetWorthFilter] = useState<NetWorthFilterDto>({});
  const [netWorthOverview, setNetWorthOverview] = useState<NetWorthOverviewDto>(EMPTY_NET_WORTH);
  const [policies, setPolicies] = useState<PolicyRowDto[]>([]);
  const [vehicles, setVehicles] = useState<VehicleRowDto[]>([]);
  const [cardsView, setCardsView] = useState<CardsViewDto>(emptyCardsView);
  const [cashView, setCashView] = useState<CashAccountsViewDto>(emptyCashView);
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
  const [addPersonOpen, setAddPersonOpen] = useState(false);
  const [addAccountOpen, setAddAccountOpen] = useState(false);
  const [customColumnsOpen, setCustomColumnsOpen] = useState(false);
  const [attachmentTarget, setAttachmentTarget] = useState<AttachmentTarget | null>(null);
  const [lockCurtain, setLockCurtain] = useState<{ reason: LockReason } | null>(null);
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

  const clearIdleTimerSync = useCallback(() => {
    if (idleTimerRef.current !== null) {
      window.clearTimeout(idleTimerRef.current);
      idleTimerRef.current = null;
    }
  }, []);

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
    setReviewData(emptyReviewData());
    setAccountsView(emptyAccountsView());
    setInvestmentsView(emptyInvestmentsView());
    setCurrencies([]);
    setQuotes([]);
    setRetirementView(emptyRetirementView());
    setSubtypes([]);
    setBenefits([]);
    setLoansView(emptyLoansView());
    setPropertiesView(emptyPropertiesView());
    setNetWorthOverview(EMPTY_NET_WORTH);
    setNetWorthFilter({});
    setPolicies([]);
    setVehicles([]);
    setCardsView(emptyCardsView());
    setCashView(emptyCashView());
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
    async (reason: LockReason) => {
      // Flush any pending debounced column-layout save before locking.
      onFlushSettingsSave();

      // Increment monotonic session generation SYNCHRONOUSLY so any in-flight reads
      // or downloads abort immediately and can never restore state after lock.
      sessionGenRef.current += 1;
      const lockGen = sessionGenRef.current;

      clearIdleTimerSync();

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
    [clearIdleTimerSync, client, onFlushSettingsSave, purgeBookMemory],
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
        clearIdleTimerSync();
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
    [clearIdleTimerSync, formatError, handleLockedError, isCurrent, purgeBookMemory],
  );

  // Shared optional accounts dependency helper used by secondary screens that display
  // account pickers (insurance/vehicles, cards/cash, budget, contributions, tax, loyalty).
  const startOptionalAccountsDep = useCallback(
    (enabled = true): PendingAccountsDep | null => {
      if (!enabled || !needsLoad("accounts")) {
        return null;
      }
      const accFilter = accountsBackendFilterRef.current;
      return {
        filterKey: serializeAccountsBackendFilter(accFilter),
        seq: nextSeq("accounts"),
        promise: client.listAccounts(accFilter),
      };
    },
    [client, needsLoad, nextSeq],
  );

  const applyOptionalAccountsDep = useCallback(
    (dep: PendingAccountsDep | null, accounts: AccountsViewDto | null, gen: number) => {
      if (dep && accounts && isCurrent("accounts", gen, dep.seq)) {
        setAccountsView(accounts);
        lastFetchedAccountsFilterKeyRef.current = dep.filterKey;
        markClean("accounts");
      }
    },
    [isCurrent, markClean],
  );

  // ---- Scoped Fetchers with per-area and shared-entity monotonic sequence guards ----

  const refreshCore = useCallback(
    async (opts?: { knownStatus?: BookStatusDto }): Promise<boolean> => {
      const gen = sessionGenRef.current;
      const seq = nextSeq("core");
      const currSeq = nextSeq("entity:currencies");
      const subSeq = nextSeq("entity:subtypes");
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
          clearIdleTimerSync();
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
        if (isCurrent("entity:currencies", gen, currSeq)) {
          setCurrencies(currencyList);
        }
        if (isCurrent("entity:subtypes", gen, subSeq)) {
          setSubtypes(subtypeList);
        }
        markClean("core");
        setGlobalError(null);
        return true;
      } catch (err) {
        handleFetchError(err, "core", gen, seq);
        return false;
      }
    },
    [clearIdleTimerSync, client, handleFetchError, isCurrent, markClean, nextSeq, purgeBookMemory],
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
        if (isCurrent("accounts", gen, seq)) {
          lastFetchedAccountsFilterKeyRef.current = null;
          markDirty(["accounts"]);
        }
        handleFetchError(err, "accounts", gen, seq);
      }
    },
    [client, handleFetchError, isCurrent, markClean, markDirty, nextSeq],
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
        lastFetchedNetWorthKeyRef.current = filterKey;
        markClean("net-worth");
        setGlobalError(null);
      } catch (err) {
        if (isCurrent("net-worth", gen, seq)) {
          lastFetchedNetWorthKeyRef.current = null;
          markDirty(["net-worth"]);
        }
        handleFetchError(err, "net-worth", gen, seq);
      }
    },
    [client, handleFetchError, isCurrent, markClean, markDirty, nextSeq],
  );

  const refreshInvestments = useCallback(async () => {
    const gen = sessionGenRef.current;
    const seq = nextSeq("investments");
    const currSeq = nextSeq("entity:currencies");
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
      if (isCurrent("entity:currencies", gen, currSeq)) {
        setCurrencies(currencyList);
      }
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
    const subSeq = nextSeq("entity:subtypes");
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
      if (isCurrent("entity:subtypes", gen, subSeq)) {
        setSubtypes(subtypeList);
      }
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
    const propSeq = nextSeq("entity:properties");
    const polSeq = nextSeq("entity:policies");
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
      if (isCurrent("entity:properties", gen, propSeq)) {
        setPropertiesView(properties);
      }
      if (isCurrent("entity:policies", gen, polSeq)) {
        setPolicies(policyList);
      }
      markClean("loans-property");
      setGlobalError(null);
    } catch (err) {
      handleFetchError(err, "loans-property", gen, seq);
    }
  }, [client, handleFetchError, isCurrent, markClean, nextSeq]);

  const refreshInsuranceVehicles = useCallback(async () => {
    const gen = sessionGenRef.current;
    const seq = nextSeq("insurance-vehicles");
    const polSeq = nextSeq("entity:policies");
    const propSeq = nextSeq("entity:properties");
    const accDep = startOptionalAccountsDep();
    try {
      const [policyList, vehicleList, properties, accounts] = await Promise.all([
        client.listPolicies(),
        client.listVehicles(),
        client.listProperties(),
        accDep ? accDep.promise : Promise.resolve(null),
      ]);
      if (!isCurrent("insurance-vehicles", gen, seq)) {
        return;
      }
      if (isCurrent("entity:policies", gen, polSeq)) {
        setPolicies(policyList);
      }
      setVehicles(vehicleList);
      if (isCurrent("entity:properties", gen, propSeq)) {
        setPropertiesView(properties);
      }
      applyOptionalAccountsDep(accDep, accounts, gen);
      markClean("insurance-vehicles");
      setGlobalError(null);
    } catch (err) {
      handleFetchError(err, "insurance-vehicles", gen, seq);
    }
  }, [
    applyOptionalAccountsDep,
    client,
    handleFetchError,
    isCurrent,
    markClean,
    nextSeq,
    startOptionalAccountsDep,
  ]);

  const refreshCardsCash = useCallback(async () => {
    const gen = sessionGenRef.current;
    const seq = nextSeq("cards-cash");
    const accDep = startOptionalAccountsDep();
    try {
      const [cards, cashAccounts, accounts] = await Promise.all([
        client.listCards(),
        client.listCashAccounts(),
        accDep ? accDep.promise : Promise.resolve(null),
      ]);
      if (!isCurrent("cards-cash", gen, seq)) {
        return;
      }
      setCardsView(cards);
      setCashView(cashAccounts);
      applyOptionalAccountsDep(accDep, accounts, gen);
      markClean("cards-cash");
      setGlobalError(null);
    } catch (err) {
      handleFetchError(err, "cards-cash", gen, seq);
    }
  }, [
    applyOptionalAccountsDep,
    client,
    handleFetchError,
    isCurrent,
    markClean,
    nextSeq,
    startOptionalAccountsDep,
  ]);

  const refreshBudget = useCallback(
    async (opts?: { ym?: { year: number; month: number }; includeDeps?: boolean }) => {
      const ym = opts?.ym ?? effectiveBudgetYmRef.current;
      const key = `${ym.year}-${ym.month}`;
      const gen = sessionGenRef.current;
      const seq = nextSeq("budget");
      lastFetchedBudgetKeyRef.current = key;
      const accDep = startOptionalAccountsDep(Boolean(opts?.includeDeps));
      const fetchPropsAndPolicies = Boolean(
        opts?.includeDeps && (needsLoad("loans-property") || needsLoad("insurance-vehicles")),
      );
      const propSeq = fetchPropsAndPolicies ? nextSeq("entity:properties") : 0;
      const polSeq = fetchPropsAndPolicies ? nextSeq("entity:policies") : 0;
      try {
        const [budget, accounts, properties, policyList] = await Promise.all([
          client.getBudgetView(ym.year, ym.month),
          accDep ? accDep.promise : Promise.resolve(null),
          fetchPropsAndPolicies ? client.listProperties() : Promise.resolve(null),
          fetchPropsAndPolicies ? client.listPolicies() : Promise.resolve(null),
        ]);
        if (!isCurrent("budget", gen, seq)) {
          return;
        }
        setBudgetView(budget);
        lastFetchedBudgetKeyRef.current = key;
        applyOptionalAccountsDep(accDep, accounts, gen);
        if (properties && isCurrent("entity:properties", gen, propSeq)) {
          setPropertiesView(properties);
        }
        if (policyList && isCurrent("entity:policies", gen, polSeq)) {
          setPolicies(policyList);
        }
        markClean("budget");
        setGlobalError(null);
      } catch (err) {
        if (isCurrent("budget", gen, seq)) {
          lastFetchedBudgetKeyRef.current = null;
          markDirty(["budget"]);
        }
        handleFetchError(err, "budget", gen, seq);
      }
    },
    [
      applyOptionalAccountsDep,
      client,
      handleFetchError,
      isCurrent,
      markClean,
      markDirty,
      needsLoad,
      nextSeq,
      startOptionalAccountsDep,
    ],
  );

  const refreshContributions = useCallback(
    async (opts?: { year?: number; includeDeps?: boolean }) => {
      const yr = opts?.year ?? effectiveContributionYearRef.current;
      const gen = sessionGenRef.current;
      const seq = nextSeq("contributions");
      lastFetchedContribYearRef.current = yr;
      const accDep = startOptionalAccountsDep(Boolean(opts?.includeDeps));
      const fetchSubtypes = Boolean(opts?.includeDeps && needsLoad("core"));
      const subSeq = fetchSubtypes ? nextSeq("entity:subtypes") : 0;
      try {
        const [contributions, accounts, subtypeList] = await Promise.all([
          client.getContributionsOverview(yr),
          accDep ? accDep.promise : Promise.resolve(null),
          fetchSubtypes ? client.listAccountSubtypes() : Promise.resolve(null),
        ]);
        if (!isCurrent("contributions", gen, seq)) {
          return;
        }
        setContributionsOverview(contributions);
        lastFetchedContribYearRef.current = yr;
        applyOptionalAccountsDep(accDep, accounts, gen);
        if (subtypeList && isCurrent("entity:subtypes", gen, subSeq)) {
          setSubtypes(subtypeList);
        }
        markClean("contributions");
        setGlobalError(null);
      } catch (err) {
        if (isCurrent("contributions", gen, seq)) {
          lastFetchedContribYearRef.current = null;
          markDirty(["contributions"]);
        }
        handleFetchError(err, "contributions", gen, seq);
      }
    },
    [
      applyOptionalAccountsDep,
      client,
      handleFetchError,
      isCurrent,
      markClean,
      markDirty,
      needsLoad,
      nextSeq,
      startOptionalAccountsDep,
    ],
  );

  const refreshTax = useCallback(async () => {
    const gen = sessionGenRef.current;
    const seq = nextSeq("tax");
    const accDep = startOptionalAccountsDep();
    try {
      const [taxYearList, pinnedLinkList, accounts] = await Promise.all([
        client.listTaxYears(),
        client.listPinnedLinks(),
        accDep ? accDep.promise : Promise.resolve(null),
      ]);
      if (!isCurrent("tax", gen, seq)) {
        return;
      }
      setTaxYears(taxYearList);
      setPinnedLinks(pinnedLinkList);
      applyOptionalAccountsDep(accDep, accounts, gen);
      markClean("tax");
      setGlobalError(null);
    } catch (err) {
      handleFetchError(err, "tax", gen, seq);
    }
  }, [
    applyOptionalAccountsDep,
    client,
    handleFetchError,
    isCurrent,
    markClean,
    nextSeq,
    startOptionalAccountsDep,
  ]);

  const refreshLoyalty = useCallback(async () => {
    const gen = sessionGenRef.current;
    const seq = nextSeq("loyalty");
    const accDep = startOptionalAccountsDep();
    try {
      const [loyaltyProgramList, loyaltyActivityList, accounts] = await Promise.all([
        client.listLoyaltyPrograms(),
        client.listLoyaltyActivities(),
        accDep ? accDep.promise : Promise.resolve(null),
      ]);
      if (!isCurrent("loyalty", gen, seq)) {
        return;
      }
      setLoyaltyPrograms(loyaltyProgramList);
      setLoyaltyActivities(loyaltyActivityList);
      applyOptionalAccountsDep(accDep, accounts, gen);
      markClean("loyalty");
      setGlobalError(null);
    } catch (err) {
      handleFetchError(err, "loyalty", gen, seq);
    }
  }, [
    applyOptionalAccountsDep,
    client,
    handleFetchError,
    isCurrent,
    markClean,
    nextSeq,
    startOptionalAccountsDep,
  ]);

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

  // Scoped mutation handlers.
  const handleActiveScreenMutation = useCallback(async () => {
    markDirty();
    await refreshScreen(screenRef.current, { force: true });
  }, [markDirty, refreshScreen]);

  const handleAgendaDataUpdated = useCallback(async () => {
    markDirty();
    await refreshAgenda();
    void runBackgroundNotificationSync();
  }, [markDirty, refreshAgenda, runBackgroundNotificationSync]);

  const handleManualRefresh = useCallback(async () => {
    markDirty();
    await refreshScreen(screenRef.current, { force: true, includeCore: true });
  }, [markDirty, refreshScreen]);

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

  // Instant RegisterGrid local patches.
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

  // Initial unlock loader: core + active screen ONLY + single background notification sync.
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

  // Scoped filter-change effects.
  useEffect(() => {
    if (!bookStatus.unlocked || screen !== "register") {
      return;
    }
    if (lastFetchedAccountsFilterKeyRef.current === accountsBackendFilterKey) {
      return;
    }
    void refreshAccounts(accountsBackendFilterRef.current);
  }, [bookStatus.unlocked, screen, accountsBackendFilterKey, refreshAccounts]);

  useEffect(() => {
    if (!bookStatus.unlocked || screen !== "net-worth") {
      return;
    }
    if (lastFetchedNetWorthKeyRef.current === netWorthFilterKey) {
      return;
    }
    void refreshNetWorth(netWorthFilterRef.current);
  }, [bookStatus.unlocked, screen, netWorthFilterKey, refreshNetWorth]);

  useEffect(() => {
    if (!bookStatus.unlocked || screen !== "budget") {
      return;
    }
    if (lastFetchedBudgetKeyRef.current === effectiveBudgetKey) {
      return;
    }
    void refreshBudget({ ym: effectiveBudgetYmRef.current, includeDeps: false });
  }, [bookStatus.unlocked, screen, effectiveBudgetKey, refreshBudget]);

  useEffect(() => {
    if (!bookStatus.unlocked || screen !== "contributions") {
      return;
    }
    if (lastFetchedContribYearRef.current === effectiveContributionYear) {
      return;
    }
    void refreshContributions({ year: effectiveContributionYear, includeDeps: false });
  }, [bookStatus.unlocked, screen, effectiveContributionYear, refreshContributions]);

  const isMobile = Boolean(bookStatus.is_mobile);

  useIdleLock({
    unlocked: bookStatus.unlocked,
    idleMinutes: bookStatus.idle_minutes,
    isMobile,
    onLock: useCallback(
      (reason: LockReason) => {
        void performLock(reason);
      },
      [performLock],
    ),
    timerRef: idleTimerRef,
  });

  const reportingCurrency = bookStatus.reporting_currency || "USD";
  const reportingScale = bookStatus.reporting_scale ?? defaultCurrencyScale(reportingCurrency);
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

  const clearSelectedRow = useCallback(() => {
    setSelectedRowId(null);
  }, []);

  const handleSelectRow = useCallback(
    (row: AccountRowDto) => {
      setSelectedRowId(row.id);
      if (!loadedAreasRef.current.has("register-meta")) {
        void refreshRegisterMeta();
      }
    },
    [refreshRegisterMeta],
  );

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

  const handleOpenRowAttachmentsFromDrawer = useCallback((row: AccountRowDto) => {
    setSelectedRowId(null);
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

  const bookMode: BookMode = bookStatus.mode ?? (isMobile ? "hosted" : "embedded");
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

  const handleChangeHost = useCallback(async () => {
    clearIdleTimerSync();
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
  }, [clearIdleTimerSync, client, purgeBookMemory]);

  const handleKeychainCleared = useCallback(() => {
    setBookStatus((prev) => ({ ...prev, keychain_has_token: false }));
  }, []);

  const handleBookUnlocked = useCallback(
    (status: BookStatusDto) => {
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
    },
    [resetFetchTracking],
  );

  const dismissLockCurtain = useCallback(() => {
    setLockCurtain(null);
  }, []);

  const clearGlobalError = useCallback(() => {
    setGlobalError(null);
  }, []);

  return {
    bookStatus,
    lastPath,
    lastHostUrl,
    screen,
    registerTab,
    setRegisterTab,
    filter,
    setFilter,
    people,
    reviewData,
    accountsView,
    investmentsView,
    currencies,
    quotes,
    retirementView,
    subtypes,
    benefits,
    loansView,
    propertiesView,
    netWorthFilter,
    setNetWorthFilter,
    netWorthOverview,
    policies,
    vehicles,
    cardsView,
    cashView,
    effectiveBudgetYm,
    budgetView,
    effectiveContributionYear,
    setContributionTaxYear,
    contributionsOverview,
    taxYears,
    pinnedLinks,
    loyaltyPrograms,
    loyaltyActivities,
    identityDocuments,
    creditScores,
    latestCreditScores,
    agendaView,
    lastNotificationSync,
    setLastNotificationSync,
    customColumnDefs,
    customColumnValues,
    accountAttachmentsMeta,
    exportableRegisters,
    selectedRow,
    clearSelectedRow,
    highlightedRowId,
    addPersonOpen,
    setAddPersonOpen,
    addAccountOpen,
    setAddAccountOpen,
    customColumnsOpen,
    setCustomColumnsOpen,
    attachmentTarget,
    setAttachmentTarget,
    lockCurtain,
    dismissLockCurtain,
    lockEpoch,
    sessionGenRef,
    globalError,
    clearGlobalError,
    reportingCurrency,
    reportingScale,
    today,
    isMobile,
    bookMode,
    schemaMismatch,
    isReadOnlyMismatch,
    performLock,
    handleLockedError,
    handleActiveScreenMutation,
    handleAgendaDataUpdated,
    handleManualRefresh,
    handleCoreEntityCreated,
    handleCustomColumnsUpdated,
    handleAttachmentsUpdated,
    handleRegisterBalanceSaved,
    handleRegisterUndoApplied,
    handleRegisterCustomValueSaved,
    navigateToScreen,
    handleSelectRow,
    handleOpenCustomColumns,
    handleOpenAttachments,
    handleOpenRowAttachmentsFromDrawer,
    handleSearchHitSelect,
    handleChangeBudgetMonth,
    handleRetryDisconnected,
    handleChangeHost,
    handleKeychainCleared,
    handleBookUnlocked,
  };
}
