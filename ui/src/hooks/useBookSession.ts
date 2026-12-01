import {
  startTransition,
  useCallback,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  type Dispatch,
  type MutableRefObject,
  type SetStateAction,
} from "react";
import type { AttachmentTarget } from "@/components/AttachmentsDrawer";
import type { RegisterTabId } from "@/components/RegisterGrid";
import {
  filterNeedsClosedRows,
  isClosedOnDate,
  type AccountStatusFilter,
} from "@/components/StatusFilterBar";
import { useI18n } from "@/i18n/I18nProvider";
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
  BookSettingsSummaryDto,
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
  EducationOverviewDto,
  ExportableRegistersDto,
  IdentityDocumentDto,
  InvestmentsViewDto,
  LoansViewDto,
  LoyaltyActivityDto,
  LoyaltyProgramDto,
  NavCountsDto,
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
  SignupBonusViewDto,
  TaxYearDto,
  UndoResponseDto,
  VehicleRowDto,
} from "@/ipc/types";
import {
  INITIAL_BOOK_STATUS,
  INITIAL_REGISTER_FILTER,
  SEARCH_TABLE_TO_SCREEN,
  normalizeAccountStatusDefault,
  normalizeStartScreen,
  parseYearMonth,
  serializeAccountsBackendFilter,
  ignoredPeopleForScreen,
  serializeNetWorthFilter,
  type ActiveScreen,
  type DataArea,
  type LockReason,
} from "./appDefaults";
import {
  bookDataReducer,
  createEmptyBookDataState,
  findSelectedAccountRow,
} from "./useBookDataStore";
import { useIdleLock } from "./useIdleLock";
import { useScopedRefresh } from "./useScopedRefresh";

export interface UseBookSessionOptions {
  client: CaiShenClient;
  settings: DeviceSettingsDto;
  onFlushSettingsSave: () => void;
  onBeforeLockOrPurge?: () => void;
}

export interface UseBookSessionResult {
  bookStatus: BookStatusDto;
  lastPath: string | null;
  lastHostUrl: string | null;
  screen: ActiveScreen;
  registerTab: RegisterTabId;
  setRegisterTab: Dispatch<SetStateAction<RegisterTabId>>;
  registerStatusFilter: AccountStatusFilter;
  setRegisterStatusFilter: (next: AccountStatusFilter) => void;
  cardsStatusFilter: AccountStatusFilter;
  setCardsStatusFilter: Dispatch<SetStateAction<AccountStatusFilter>>;
  cashStatusFilter: AccountStatusFilter;
  setCashStatusFilter: Dispatch<SetStateAction<AccountStatusFilter>>;
  investmentsStatusFilter: AccountStatusFilter;
  setInvestmentsStatusFilter: Dispatch<SetStateAction<AccountStatusFilter>>;
  retirementStatusFilter: AccountStatusFilter;
  setRetirementStatusFilter: Dispatch<SetStateAction<AccountStatusFilter>>;
  educationStatusFilter: AccountStatusFilter;
  setEducationStatusFilter: Dispatch<SetStateAction<AccountStatusFilter>>;
  loansStatusFilter: AccountStatusFilter;
  setLoansStatusFilter: Dispatch<SetStateAction<AccountStatusFilter>>;
  propertiesStatusFilter: AccountStatusFilter;
  setPropertiesStatusFilter: Dispatch<SetStateAction<AccountStatusFilter>>;
  policiesStatusFilter: AccountStatusFilter;
  setPoliciesStatusFilter: Dispatch<SetStateAction<AccountStatusFilter>>;
  filter: RegisterFilterDto;
  setFilter: Dispatch<SetStateAction<RegisterFilterDto>>;
  isRegisterFiltered: boolean;
  coreLoaded: boolean;
  navCounts: NavCountsDto | null;
  isAreaFresh: (area: DataArea) => boolean;
  isScreenLoaded: (screen: ActiveScreen) => boolean;
  people: PersonDto[];
  reviewData: NeedsReviewDto;
  accountsView: AccountsViewDto;
  investmentsView: InvestmentsViewDto;
  currencies: CurrencyDto[];
  quotes: QuoteDto[];
  retirementView: RetirementEducationViewDto;
  subtypes: AccountSubtypeDto[];
  benefits: BenefitsRecordDto[];
  educationOverview: EducationOverviewDto;
  signupBonuses: SignupBonusViewDto[];
  loansView: LoansViewDto;
  propertiesView: PropertiesViewDto;
  netWorthFilter: NetWorthFilterDto;
  setNetWorthFilter: (next: NetWorthFilterDto) => void;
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
  handleSelectedRowUpdated: (row: AccountRowDto) => void;
  highlightedRowId: number | null;
  addPersonOpen: boolean;
  setAddPersonOpen: Dispatch<SetStateAction<boolean>>;
  addAccountOpen: boolean;
  setAddAccountOpen: Dispatch<SetStateAction<boolean>>;
  customColumnsOpen: boolean;
  setCustomColumnsOpen: Dispatch<SetStateAction<boolean>>;
  attachmentTarget: AttachmentTarget | null;
  setAttachmentTarget: Dispatch<SetStateAction<AttachmentTarget | null>>;
  setupWizardOpen: boolean;
  openSetupWizard: () => void;
  finishSetupWizard: () => void;
  refreshBackupExport: () => Promise<void>;
  refreshAgenda: () => Promise<void>;
  applyBookSettingsSummary: (summary: BookSettingsSummaryDto) => void;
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
  handleDrawerBalanceSaved: (res: SaveBalanceResponseDto) => void;
  handleRegisterUndoApplied: (res: UndoResponseDto) => void;
  handleRegisterCustomValueSaved: (
    defId: number,
    recordId: number,
    saved: CustomColumnValueDto | null,
    nextRowVersion: number,
  ) => void;
  undoCount: number;
  undoTopLabel: string | null;
  navigateToScreen: (nextScreen: ActiveScreen) => void;
  handleSelectRow: (row: AccountRowDto) => void;
  handleOpenCustomColumns: () => void;
  handleOpenAttachments: (row: AccountRowDto) => void;
  handleOpenRowAttachmentsFromDrawer: (row: AccountRowDto) => void;
  handleSearchHitSelect: (hit: SearchHitDto) => void;
  searchTarget: SearchHitDto | null;
  searchNavigationId: number;
  handleChangeBudgetMonth: (year: number, month: number) => void;
  handleRetryDisconnected: () => Promise<void>;
  handleChangeHost: () => Promise<void>;
  handleKeychainCleared: () => void;
  handleBookUnlocked: (status: BookStatusDto, opts?: { newlyCreated?: boolean }) => void;
}

/**
 * Coordinates unlocked book session lifecycle, synchronous lock-curtain purge,
 * navigation, global search routing, and modal state atop `bookDataReducer`,
 * `useScopedRefresh`, and `useIdleLock`.
 */
export function useBookSession({
  client,
  settings,
  onFlushSettingsSave,
  onBeforeLockOrPurge,
}: UseBookSessionOptions): UseBookSessionResult {
  const { t, formatError } = useI18n();
  const tRef = useRef(t);
  tRef.current = t;
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const onBeforeLockOrPurgeRef = useRef(onBeforeLockOrPurge);
  onBeforeLockOrPurgeRef.current = onBeforeLockOrPurge;
  const userNavigatedRef = useRef(false);

  const [data, dispatchData] = useReducer(bookDataReducer, undefined, createEmptyBookDataState);

  const defaultAccountStatus = normalizeAccountStatusDefault(settings.default_account_status);
  const defaultStartScreen = normalizeStartScreen(settings.default_start_screen);
  const prevDefaultAccountStatusRef = useRef<AccountStatusFilter>(defaultAccountStatus);
  const prevDefaultStartScreenRef = useRef<ActiveScreen>(defaultStartScreen);

  const [bookStatus, setBookStatus] = useState<BookStatusDto>(INITIAL_BOOK_STATUS);
  const [lastPath, setLastPath] = useState<string | null>(null);
  const [lastHostUrl, setLastHostUrl] = useState<string | null>(null);
  const [screen, setScreen] = useState<ActiveScreen>(defaultStartScreen);
  const [searchTarget, setSearchTarget] = useState<SearchHitDto | null>(null);
  const [searchNavigationId, setSearchNavigationId] = useState(0);
  const screenRef = useRef<ActiveScreen>(screen);
  screenRef.current = screen;

  const [registerTab, setRegisterTab] = useState<RegisterTabId>("all");
  const [registerStatusFilter, setRegisterStatusFilterState] =
    useState<AccountStatusFilter>(defaultAccountStatus);
  const [cardsStatusFilter, setCardsStatusFilter] =
    useState<AccountStatusFilter>(defaultAccountStatus);
  const [cashStatusFilter, setCashStatusFilter] =
    useState<AccountStatusFilter>(defaultAccountStatus);
  const [investmentsStatusFilter, setInvestmentsStatusFilter] =
    useState<AccountStatusFilter>(defaultAccountStatus);
  const [retirementStatusFilter, setRetirementStatusFilter] =
    useState<AccountStatusFilter>(defaultAccountStatus);
  const [educationStatusFilter, setEducationStatusFilter] =
    useState<AccountStatusFilter>(defaultAccountStatus);
  const [loansStatusFilter, setLoansStatusFilter] =
    useState<AccountStatusFilter>(defaultAccountStatus);
  const [propertiesStatusFilter, setPropertiesStatusFilter] =
    useState<AccountStatusFilter>(defaultAccountStatus);
  const [policiesStatusFilter, setPoliciesStatusFilter] =
    useState<AccountStatusFilter>(defaultAccountStatus);
  const [filter, setFilter] = useState<RegisterFilterDto>(() => ({
    ...INITIAL_REGISTER_FILTER,
    include_closed: filterNeedsClosedRows(defaultAccountStatus),
  }));
  const selectedPersonId = filter.person_id ?? null;
  const registerIgnored = ignoredPeopleForScreen(settings, "register");
  const netWorthIgnoredPersonIds = ignoredPeopleForScreen(settings, "net-worth");
  const registerPersonId = selectedPersonId != null && registerIgnored.includes(selectedPersonId) ? null : selectedPersonId;
  const netWorthPersonId = selectedPersonId != null && netWorthIgnoredPersonIds.includes(selectedPersonId) ? null : selectedPersonId;
  const [netWorthOptions, setNetWorthOptions] = useState<Pick<NetWorthFilterDto, "include_entities">>({});
  const netWorthFilter = useMemo<NetWorthFilterDto>(
    () => ({
      ...netWorthOptions,
      person_id: netWorthPersonId,
      ...(netWorthIgnoredPersonIds.length ? { ignored_person_ids: [...netWorthIgnoredPersonIds] } : {}),
    }),
    [netWorthOptions, netWorthPersonId, netWorthIgnoredPersonIds],
  );
  const setNetWorthFilter = useCallback((next: NetWorthFilterDto) => {
    setNetWorthOptions({ include_entities: next.include_entities });
    setFilter((prev) => ({ ...prev, person_id: next.person_id ?? null }));
  }, []);
  const [budgetMonth, setBudgetMonth] = useState<{ year: number; month: number } | null>(null);
  const [contributionTaxYear, setContributionTaxYear] = useState<number | null>(null);

  const setRegisterStatusFilter = useCallback((next: AccountStatusFilter) => {
    setRegisterStatusFilterState(next);
    const nextIncludeClosed = filterNeedsClosedRows(next);
    setFilter((prev) => {
      if (Boolean(prev.include_closed) === nextIncludeClosed) {
        return prev;
      }
      return { ...prev, include_closed: nextIncludeClosed };
    });
  }, []);

  const [selectedRowId, setSelectedRowId] = useState<number | null>(null);
  const selectedRowIdRef = useRef<number | null>(selectedRowId);
  selectedRowIdRef.current = selectedRowId;
  const [selectedRowOverride, setSelectedRowOverride] = useState<AccountRowDto | null>(null);
  const [highlightedRowId, setHighlightedRowId] = useState<number | null>(null);
  const [addPersonOpen, setAddPersonOpen] = useState(false);
  const [addAccountOpen, setAddAccountOpen] = useState(false);
  const [customColumnsOpen, setCustomColumnsOpen] = useState(false);
  const [attachmentTarget, setAttachmentTarget] = useState<AttachmentTarget | null>(null);
  const [setupWizardOpen, setSetupWizardOpen] = useState(false);
  const [lockCurtain, setLockCurtain] = useState<{ reason: LockReason } | null>(null);
  const [lockEpoch, setLockEpoch] = useState(0);
  const [globalError, setGlobalError] = useState<string | null>(null);
  const [undoStack, setUndoStack] = useState<string[]>([]);

  const idleTimerRef = useRef<number | null>(null);
  const sessionGenRef = useRef(0);
  const unlockedInitGenRef = useRef<number>(-1);
  const bookUnlockedRef = useRef(bookStatus.unlocked);
  bookUnlockedRef.current = bookStatus.unlocked;
  const hasCustomColumnsRef = useRef(data.customColumnDefs.length > 0);
  hasCustomColumnsRef.current = data.customColumnDefs.length > 0;
  const customColumnDefsRef = useRef(data.customColumnDefs);
  customColumnDefsRef.current = data.customColumnDefs;
  const accountsViewRef = useRef(data.accountsView);
  accountsViewRef.current = data.accountsView;
  const bookDataRef = useRef(data);
  bookDataRef.current = data;
  const registerStatusFilterRef = useRef(registerStatusFilter);
  registerStatusFilterRef.current = registerStatusFilter;
  const sessionTodayRef = useRef("");
  const highlightTimerRef = useRef<number | null>(null);
  const highlightGenRef = useRef(0);

  // Backend filter for listAccounts intentionally excludes `sort_by`/`sort_desc`
  // because RegisterGrid sorts client-side with a cached Intl.Collator.
  const registerIncludeClosed =
    filterNeedsClosedRows(registerStatusFilter) || Boolean(filter.include_closed);
  const accountsBackendFilter = useMemo<RegisterFilterDto>(() => {
    return {
      person_id: registerPersonId,
      include_closed: registerIncludeClosed,
      include_entities: filter.include_entities !== false,
      kinds: null,
      bucket: filter.bucket ?? null,
      as_of: filter.as_of ?? null,
      filter_field: filter.filter_field ?? null,
      filter_value: filter.filter_value ?? null,
    };
  }, [
    registerPersonId,
    registerIncludeClosed,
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

  const cardsIncludeClosed = filterNeedsClosedRows(cardsStatusFilter);
  const cardsIncludeClosedRef = useRef(cardsIncludeClosed);
  cardsIncludeClosedRef.current = cardsIncludeClosed;

  const cashIncludeClosed = filterNeedsClosedRows(cashStatusFilter);
  const cashIncludeClosedRef = useRef(cashIncludeClosed);
  cashIncludeClosedRef.current = cashIncludeClosed;

  const investmentsIncludeClosed = filterNeedsClosedRows(investmentsStatusFilter);
  const investmentsIncludeClosedRef = useRef(investmentsIncludeClosed);
  investmentsIncludeClosedRef.current = investmentsIncludeClosed;

  const retirementIncludeClosed = filterNeedsClosedRows(retirementStatusFilter);
  const retirementIncludeClosedRef = useRef(retirementIncludeClosed);
  retirementIncludeClosedRef.current = retirementIncludeClosed;

  const educationIncludeClosed = filterNeedsClosedRows(educationStatusFilter);
  const educationIncludeClosedRef = useRef(educationIncludeClosed);
  educationIncludeClosedRef.current = educationIncludeClosed;

  const loansIncludeClosed = filterNeedsClosedRows(loansStatusFilter);
  const loansIncludeClosedRef = useRef(loansIncludeClosed);
  loansIncludeClosedRef.current = loansIncludeClosed;

  const propertiesIncludeClosed = filterNeedsClosedRows(propertiesStatusFilter);
  const propertiesIncludeClosedRef = useRef(propertiesIncludeClosed);
  propertiesIncludeClosedRef.current = propertiesIncludeClosed;

  const netWorthFilterRef = useRef(netWorthFilter);
  netWorthFilterRef.current = netWorthFilter;
  const netWorthFilterKey = useMemo(
    () => serializeNetWorthFilter(netWorthFilter),
    [netWorthFilter],
  );

  const effectiveBudgetYm = useMemo(
    () => budgetMonth ?? parseYearMonth(bookStatus.today),
    [budgetMonth, bookStatus.today],
  );
  const effectiveBudgetYmRef = useRef(effectiveBudgetYm);
  effectiveBudgetYmRef.current = effectiveBudgetYm;
  const effectiveBudgetKey = `${effectiveBudgetYm.year}-${effectiveBudgetYm.month}`;

  const effectiveContributionYear = useMemo(
    () => contributionTaxYear ?? parseYearMonth(bookStatus.today).year,
    [contributionTaxYear, bookStatus.today],
  );
  const effectiveContributionYearRef = useRef(effectiveContributionYear);
  effectiveContributionYearRef.current = effectiveContributionYear;

  const isRegisterFiltered = Boolean(
    registerStatusFilter !== "open" ||
      filter.person_id != null ||
      (filter.filter_field && filter.filter_value && filter.filter_value.trim().length > 0) ||
      filter.include_closed ||
      filter.include_entities === false,
  );
  const isRegisterFilteredRef = useRef(isRegisterFiltered);
  isRegisterFilteredRef.current = isRegisterFiltered;

  const clearIdleTimerSync = useCallback(() => {
    if (idleTimerRef.current !== null) {
      window.clearTimeout(idleTimerRef.current);
      idleTimerRef.current = null;
    }
  }, []);

  const resetFetchTrackingRef = useRef<() => void>(() => {});

  const clearHighlightedRow = useCallback(() => {
    if (highlightTimerRef.current !== null) {
      window.clearTimeout(highlightTimerRef.current);
      highlightTimerRef.current = null;
    }
    highlightGenRef.current += 1;
    setHighlightedRowId(null);
  }, []);

  const armHighlightedRow = useCallback((recordId: number) => {
    if (highlightTimerRef.current !== null) {
      window.clearTimeout(highlightTimerRef.current);
      highlightTimerRef.current = null;
    }
    highlightGenRef.current += 1;
    const gen = highlightGenRef.current;
    setHighlightedRowId(recordId);
    highlightTimerRef.current = window.setTimeout(() => {
      highlightTimerRef.current = null;
      if (highlightGenRef.current !== gen) {
        return;
      }
      setHighlightedRowId(null);
    }, 4000);
  }, []);

  useEffect(() => {
    return () => {
      if (highlightTimerRef.current !== null) {
        window.clearTimeout(highlightTimerRef.current);
        highlightTimerRef.current = null;
      }
      highlightGenRef.current += 1;
    };
  }, []);

  const applyDefaultAccountStatusToAll = useCallback((nextDefault: AccountStatusFilter) => {
    const nextIncludeClosed = filterNeedsClosedRows(nextDefault);
    cardsIncludeClosedRef.current = nextIncludeClosed;
    cashIncludeClosedRef.current = nextIncludeClosed;
    investmentsIncludeClosedRef.current = nextIncludeClosed;
    retirementIncludeClosedRef.current = nextIncludeClosed;
    educationIncludeClosedRef.current = nextIncludeClosed;
    loansIncludeClosedRef.current = nextIncludeClosed;
    propertiesIncludeClosedRef.current = nextIncludeClosed;
    accountsBackendFilterRef.current = {
      ...accountsBackendFilterRef.current,
      include_closed: nextIncludeClosed,
    };
    setRegisterStatusFilterState(nextDefault);
    setCardsStatusFilter(nextDefault);
    setCashStatusFilter(nextDefault);
    setInvestmentsStatusFilter(nextDefault);
    setRetirementStatusFilter(nextDefault);
    setEducationStatusFilter(nextDefault);
    setLoansStatusFilter(nextDefault);
    setPropertiesStatusFilter(nextDefault);
    setPoliciesStatusFilter(nextDefault);
    setFilter((prev) => ({
      ...prev,
      include_closed: nextIncludeClosed,
    }));
  }, []);

  useEffect(() => {
    if (prevDefaultAccountStatusRef.current === defaultAccountStatus) {
      return;
    }
    prevDefaultAccountStatusRef.current = defaultAccountStatus;
    applyDefaultAccountStatusToAll(defaultAccountStatus);
  }, [applyDefaultAccountStatusToAll, defaultAccountStatus]);

  const purgeBookMemory = useCallback(() => {
    onBeforeLockOrPurgeRef.current?.();
    const nextDefault = normalizeAccountStatusDefault(settingsRef.current.default_account_status);
    const nextIncludeClosed = filterNeedsClosedRows(nextDefault);
    cardsIncludeClosedRef.current = nextIncludeClosed;
    cashIncludeClosedRef.current = nextIncludeClosed;
    investmentsIncludeClosedRef.current = nextIncludeClosed;
    retirementIncludeClosedRef.current = nextIncludeClosed;
    educationIncludeClosedRef.current = nextIncludeClosed;
    loansIncludeClosedRef.current = nextIncludeClosed;
    propertiesIncludeClosedRef.current = nextIncludeClosed;
    accountsBackendFilterRef.current = {
      ...INITIAL_REGISTER_FILTER,
      include_closed: nextIncludeClosed,
    };
    userNavigatedRef.current = false;
    resetFetchTrackingRef.current();
    dispatchData({ type: "PURGE_ALL" });
    setRegisterTab("all");
    setRegisterStatusFilterState(nextDefault);
    setCardsStatusFilter(nextDefault);
    setCashStatusFilter(nextDefault);
    setInvestmentsStatusFilter(nextDefault);
    setRetirementStatusFilter(nextDefault);
    setEducationStatusFilter(nextDefault);
    setLoansStatusFilter(nextDefault);
    setPropertiesStatusFilter(nextDefault);
    setPoliciesStatusFilter(nextDefault);
    setFilter({
      ...INITIAL_REGISTER_FILTER,
      include_closed: nextIncludeClosed,
    });
    setNetWorthOptions({});
    setBudgetMonth(null);
    setSearchTarget(null);
    setContributionTaxYear(null);
    bookUnlockedRef.current = false;
    selectedRowIdRef.current = null;
    setSelectedRowId(null);
    setSelectedRowOverride(null);
    clearHighlightedRow();
    setAddPersonOpen(false);
    setAddAccountOpen(false);
    setCustomColumnsOpen(false);
    setAttachmentTarget(null);
    setSetupWizardOpen(false);
    setGlobalError(null);
    setUndoStack([]);
    setLockEpoch((n) => n + 1);
  }, [clearHighlightedRow]);

  const performLock = useCallback(
    async (reason: LockReason) => {
      onFlushSettingsSave();
      sessionGenRef.current += 1;
      const lockGen = sessionGenRef.current;
      clearIdleTimerSync();

      // Purge all book data and mount privacy curtain synchronously before IPC lockBook().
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

  const handleScopedFetchError = useCallback(
    (err: unknown) => {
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
      setGlobalError(formatError(ipcErr.code, ipcErr.details));
    },
    [clearIdleTimerSync, formatError, handleLockedError, purgeBookMemory],
  );

  const handleCoreStatusValid = useCallback((status: BookStatusDto) => {
    setBookStatus(status);
    if (status.path) {
      setLastPath(status.path);
    }
    if (status.host_url) {
      setLastHostUrl(status.host_url);
    }
  }, []);

  const handleCoreStatusInvalid = useCallback(
    (status: BookStatusDto) => {
      clearIdleTimerSync();
      sessionGenRef.current += 1;
      purgeBookMemory();
      setBookStatus(status);
    },
    [clearIdleTimerSync, purgeBookMemory],
  );

  const clearGlobalError = useCallback(() => {
    setGlobalError(null);
  }, []);

  const scoped = useScopedRefresh({
    client,
    dispatchData,
    sessionGenRef,
    accountsBackendFilterRef,
    netWorthFilterRef,
    cardsIncludeClosedRef,
    cashIncludeClosedRef,
    investmentsIncludeClosedRef,
    retirementIncludeClosedRef,
    educationIncludeClosedRef,
    loansIncludeClosedRef,
    propertiesIncludeClosedRef,
    effectiveBudgetYmRef,
    effectiveContributionYearRef,
    tRef,
    onCoreStatusValid: handleCoreStatusValid,
    onCoreStatusInvalid: handleCoreStatusInvalid,
    onFetchError: handleScopedFetchError,
    onClearGlobalError: clearGlobalError,
  });
  resetFetchTrackingRef.current = scoped.resetFetchTracking;

  const {
    lastFetchedAccountsFilterKeyRef,
    lastFetchedNetWorthKeyRef,
    lastFetchedCardsClosedRef,
    lastFetchedCashClosedRef,
    lastFetchedInvestmentsClosedRef,
    lastFetchedRetirementClosedRef,
    lastFetchedLoansClosedRef,
    lastFetchedPropertiesClosedRef,
    lastFetchedBudgetKeyRef,
    lastFetchedContribYearRef,
    resetFetchTracking,
    markDirty,
    markDirtyExcept,
    needsLoad,
    isAreaLoaded,
    isAreaFresh,
    isScreenLoaded,
    refreshNavCounts,
    refreshAccounts,
    refreshRegisterMeta,
    refreshAgenda,
    refreshNetWorth,
    refreshCardsOnly,
    refreshCashOnly,
    refreshInvestmentsOnly,
    refreshRetirementOnly,
    refreshLoansOnly,
    refreshPropertiesOnly,
    refreshBudget,
    refreshContributions,
    refreshBackupExport,
    refreshScreen,
    runBackgroundNotificationSync,
  } = scoped;

  // Scoped mutation handlers.
  const handleActiveScreenMutation = useCallback(async () => {
    if (!bookUnlockedRef.current) {
      return;
    }
    markDirtyExcept("core");
    await Promise.all([
      refreshScreen(screenRef.current, { force: true }),
      refreshNavCounts(),
    ]);
  }, [markDirtyExcept, refreshNavCounts, refreshScreen]);

  const handleAgendaDataUpdated = useCallback(async () => {
    markDirtyExcept("core");
    await Promise.all([refreshAgenda(), refreshNavCounts()]);
    void runBackgroundNotificationSync();
  }, [markDirtyExcept, refreshAgenda, refreshNavCounts, runBackgroundNotificationSync]);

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

  const pushUndoLabel = useCallback((label: string) => {
    const MAX_UNDO_HISTORY = 50;
    setUndoStack((prev) =>
      prev.length >= MAX_UNDO_HISTORY
        ? [...prev.slice(prev.length - (MAX_UNDO_HISTORY - 1)), label]
        : [...prev, label],
    );
  }, []);

  // Instant RegisterGrid local patches.
  const handleRegisterBalanceSaved = useCallback(
    (res: SaveBalanceResponseDto) => {
      if (res.outcome === "applied" || res.outcome === "confirmed") {
        pushUndoLabel(res.row.name);
      }
      const prevView = accountsViewRef.current;
      const prevRow = prevView.rows.find((r) => r.id === res.row.id);
      const needsReviewMayChange =
        !prevRow ||
        prevRow.staleness === "stale" ||
        prevRow.staleness === "unknown" ||
        res.row.staleness === "stale" ||
        res.row.staleness === "unknown";
      const snapshotCountMayChange =
        res.snapshot !== undefined && Boolean(prevView.snapshot) !== Boolean(res.snapshot);
      dispatchData({ type: "PATCH_BALANCE_SAVED", res });
      if (selectedRowIdRef.current === res.row.id) {
        setSelectedRowOverride(res.row);
      }
      markDirtyExcept("core", "accounts", "register-meta");
      if (isRegisterFilteredRef.current) {
        void refreshAccounts(accountsBackendFilterRef.current);
      }
      if (needsReviewMayChange || snapshotCountMayChange) {
        void refreshNavCounts();
      }
    },
    [markDirtyExcept, pushUndoLabel, refreshAccounts, refreshNavCounts],
  );

  // Drawer balance edits immediately follow with `onDataUpdated` (`handleActiveScreenMutation`),
  // so only record undo history (and patch Register in place when Register is active) without
  // firing duplicate `list_accounts` or `get_nav_counts` IPCs.
  const handleDrawerBalanceSaved = useCallback(
    (res: SaveBalanceResponseDto) => {
      if (res.outcome === "applied" || res.outcome === "confirmed") {
        pushUndoLabel(res.row.name);
      }
      if (screenRef.current === "register") {
        dispatchData({ type: "PATCH_BALANCE_SAVED", res });
      }
    },
    [pushUndoLabel],
  );

  const handleRegisterUndoApplied = useCallback(
    (res: UndoResponseDto) => {
      if (res.status === "refused" && res.reason === "empty") {
        setUndoStack([]);
        return;
      }
      setUndoStack((prev) => (prev.length > 0 ? prev.slice(0, -1) : prev));
      if (res.row) {
        dispatchData({ type: "PATCH_UNDO_APPLIED", res });
        if (selectedRowIdRef.current === res.row.id) {
          setSelectedRowOverride(res.row);
        }
      }
      markDirtyExcept("core", "accounts", "register-meta");
      if (isRegisterFilteredRef.current || !res.row) {
        void refreshAccounts(accountsBackendFilterRef.current);
      }
      if (res.status === "undone" && hasCustomColumnsRef.current) {
        void refreshRegisterMeta();
      }
      void refreshNavCounts();
    },
    [markDirtyExcept, refreshAccounts, refreshNavCounts, refreshRegisterMeta],
  );

  const handleRegisterCustomValueSaved = useCallback(
    (
      defId: number,
      recordId: number,
      saved: CustomColumnValueDto | null,
      nextRowVersion: number,
    ) => {
      const rowName = accountsViewRef.current.rows.find((r) => r.id === recordId)?.name;
      const colName = customColumnDefsRef.current.find((d) => d.id === defId)?.name;
      if (rowName) {
        pushUndoLabel(colName ? `${rowName} (${colName})` : rowName);
      } else if (colName) {
        pushUndoLabel(colName);
      }
      dispatchData({
        type: "PATCH_CUSTOM_VALUE_SAVED",
        defId,
        recordId,
        saved,
        nextRowVersion,
      });
      markDirtyExcept("core", "accounts", "register-meta");
    },
    [markDirtyExcept, pushUndoLabel],
  );

  const applyBookSettingsSummary = useCallback(
    (summary: BookSettingsSummaryDto) => {
      setBookStatus((prev) => ({
        ...prev,
        reporting_currency: summary.reporting_currency,
        reporting_scale: summary.reporting_scale,
        time_zone: summary.time_zone,
        fresh_days: summary.fresh_days,
        aging_days: summary.aging_days,
        idle_minutes: summary.idle_minutes,
        include_entities: summary.include_entities,
        sidebar_layout: summary.sidebar_layout,
      }));
      markDirty();
      void refreshNavCounts();
    },
    [markDirty, refreshNavCounts],
  );

  const searchSelectSeqRef = useRef(0);

  const navigateToScreen = useCallback(
    (nextScreen: ActiveScreen, opts?: { accountsFilterOverride?: RegisterFilterDto; searchHit?: SearchHitDto }) => {
      searchSelectSeqRef.current += 1;
      if (nextScreen !== "register") {
        clearHighlightedRow();
      }
      userNavigatedRef.current = true;
      if (bookUnlockedRef.current) {
        void refreshScreen(nextScreen, opts);
      }
      startTransition(() => {
        setScreen(nextScreen);
        setSearchTarget(opts?.searchHit ?? null);
        if (opts?.searchHit) setSearchNavigationId((id) => id + 1);
      });
    },
    [clearHighlightedRow, refreshScreen],
  );

  // If device settings hydrate with a non-default start screen before the user navigates,
  // honor it immediately on startup (e.g. when already unlocked).
  useEffect(() => {
    if (prevDefaultStartScreenRef.current === defaultStartScreen) {
      return;
    }
    prevDefaultStartScreenRef.current = defaultStartScreen;
    if (!userNavigatedRef.current && screenRef.current !== defaultStartScreen) {
      screenRef.current = defaultStartScreen;
      setScreen(defaultStartScreen);
      if (bookUnlockedRef.current) {
        void refreshScreen(defaultStartScreen);
      }
    }
  }, [defaultStartScreen, refreshScreen]);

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
        // The desktop reports embedded before any ledger has been opened.
        setBookStatus(
          !status.unlocked && status.mode === "embedded" && !status.path
            ? { ...status, mode: undefined }
            : status,
        );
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
  }, [bookStatus.unlocked, screen, accountsBackendFilterKey, lastFetchedAccountsFilterKeyRef, refreshAccounts]);

  useEffect(() => {
    if (!bookStatus.unlocked || screen !== "net-worth") {
      return;
    }
    if (lastFetchedNetWorthKeyRef.current === netWorthFilterKey) {
      return;
    }
    void refreshNetWorth(netWorthFilterRef.current);
  }, [bookStatus.unlocked, screen, netWorthFilterKey, lastFetchedNetWorthKeyRef, refreshNetWorth]);

  useEffect(() => {
    if (!bookStatus.unlocked || screen !== "credit-cards") {
      return;
    }
    if (lastFetchedCardsClosedRef.current === cardsIncludeClosed) {
      return;
    }
    void refreshCardsOnly(cardsIncludeClosed);
  }, [
    bookStatus.unlocked,
    screen,
    cardsIncludeClosed,
    lastFetchedCardsClosedRef,
    refreshCardsOnly,
  ]);

  useEffect(() => {
    if (!bookStatus.unlocked || screen !== "bank-accounts") {
      return;
    }
    if (lastFetchedCashClosedRef.current === cashIncludeClosed) {
      return;
    }
    void refreshCashOnly(cashIncludeClosed);
  }, [
    bookStatus.unlocked,
    screen,
    cashIncludeClosed,
    lastFetchedCashClosedRef,
    refreshCashOnly,
  ]);

  useEffect(() => {
    if (!bookStatus.unlocked || screen !== "investments") {
      return;
    }
    if (lastFetchedInvestmentsClosedRef.current === investmentsIncludeClosed) {
      return;
    }
    void refreshInvestmentsOnly(investmentsIncludeClosed);
  }, [
    bookStatus.unlocked,
    screen,
    investmentsIncludeClosed,
    lastFetchedInvestmentsClosedRef,
    refreshInvestmentsOnly,
  ]);

  useEffect(() => {
    if (!bookStatus.unlocked || screen !== "retirement") {
      return;
    }
    if (lastFetchedRetirementClosedRef.current === retirementIncludeClosed) {
      return;
    }
    void refreshRetirementOnly(retirementIncludeClosed);
  }, [
    bookStatus.unlocked,
    screen,
    retirementIncludeClosed,
    lastFetchedRetirementClosedRef,
    refreshRetirementOnly,
  ]);

  useEffect(() => {
    if (!bookStatus.unlocked || screen !== "education") {
      return;
    }
    if (lastFetchedRetirementClosedRef.current === educationIncludeClosed) {
      return;
    }
    void refreshRetirementOnly(educationIncludeClosed);
  }, [
    bookStatus.unlocked,
    screen,
    educationIncludeClosed,
    lastFetchedRetirementClosedRef,
    refreshRetirementOnly,
  ]);

  useEffect(() => {
    if (!bookStatus.unlocked || screen !== "assets-property") {
      return;
    }
    if (lastFetchedLoansClosedRef.current === loansIncludeClosed) {
      return;
    }
    void refreshLoansOnly(loansIncludeClosed);
  }, [
    bookStatus.unlocked,
    screen,
    loansIncludeClosed,
    lastFetchedLoansClosedRef,
    refreshLoansOnly,
  ]);

  useEffect(() => {
    if (!bookStatus.unlocked || screen !== "assets-property") {
      return;
    }
    if (lastFetchedPropertiesClosedRef.current === propertiesIncludeClosed) {
      return;
    }
    void refreshPropertiesOnly(propertiesIncludeClosed);
  }, [
    bookStatus.unlocked,
    screen,
    propertiesIncludeClosed,
    lastFetchedPropertiesClosedRef,
    refreshPropertiesOnly,
  ]);

  useEffect(() => {
    if (!bookStatus.unlocked || screen !== "budget") {
      return;
    }
    if (lastFetchedBudgetKeyRef.current === effectiveBudgetKey) {
      return;
    }
    void refreshBudget({ ym: effectiveBudgetYmRef.current, includeDeps: false });
  }, [bookStatus.unlocked, screen, effectiveBudgetKey, lastFetchedBudgetKeyRef, refreshBudget]);

  useEffect(() => {
    if (!bookStatus.unlocked || screen !== "contributions") {
      return;
    }
    if (lastFetchedContribYearRef.current === effectiveContributionYear) {
      return;
    }
    void refreshContributions({ year: effectiveContributionYear, includeDeps: false });
  }, [
    bookStatus.unlocked,
    screen,
    effectiveContributionYear,
    lastFetchedContribYearRef,
    refreshContributions,
  ]);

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
  const today = data.reviewData.today || bookStatus.today || "";
  sessionTodayRef.current = today;

  const selectedRow = useMemo(() => {
    if (selectedRowId === null) {
      return null;
    }
    const fromStore = findSelectedAccountRow(data, selectedRowId);
    if (selectedRowOverride && selectedRowOverride.id === selectedRowId) {
      if (!fromStore || selectedRowOverride.version >= fromStore.version) {
        return selectedRowOverride;
      }
    }
    return fromStore;
  }, [data, selectedRowId, selectedRowOverride]);

  const clearSelectedRow = useCallback(() => {
    selectedRowIdRef.current = null;
    setSelectedRowId(null);
    setSelectedRowOverride(null);
  }, []);

  const handleSelectedRowUpdated = useCallback((row: AccountRowDto) => {
    if (!bookUnlockedRef.current || selectedRowIdRef.current !== row.id) {
      return;
    }
    setSelectedRowOverride(row);
  }, []);

  const handleSelectRow = useCallback(
    (row: AccountRowDto) => {
      selectedRowIdRef.current = row.id;
      setSelectedRowId(row.id);
      setSelectedRowOverride(null);
      if (!isAreaLoaded("register-meta")) {
        void refreshRegisterMeta();
      }
    },
    [isAreaLoaded, refreshRegisterMeta],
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
    selectedRowIdRef.current = null;
    setSelectedRowId(null);
    setSelectedRowOverride(null);
    setAttachmentTarget({
      recordTable: "account",
      recordId: row.id,
      recordLabel: row.name,
    });
  }, []);

  const handleSearchHitSelect = useCallback(
    (hit: SearchHitDto) => {
      if (hit.table === "account") {
        const cached = findSelectedAccountRow(bookDataRef.current, hit.record_id);
        const status: "open" | "closed" | "unknown" = cached
          ? isClosedOnDate(cached.closed_on, sessionTodayRef.current)
            ? "closed"
            : "open"
          : "unknown";
        const currentStatus = registerStatusFilterRef.current;
        let nextStatus = currentStatus;
        let includeClosed = Boolean(accountsBackendFilterRef.current.include_closed);
        if (status === "closed" && currentStatus === "open") {
          nextStatus = "all";
          includeClosed = true;
        } else if (status === "open" && currentStatus === "closed") {
          nextStatus = "open";
          includeClosed = false;
        } else if (status === "unknown" && currentStatus !== "all") {
          nextStatus = "all";
          includeClosed = true;
        }
        let includeEntities = accountsBackendFilterRef.current.include_entities !== false;
        if (accountsBackendFilterRef.current.include_entities === false && (!cached || cached.business)) {
          includeEntities = true;
        }
        const nextBackendFilter: RegisterFilterDto = {
          ...accountsBackendFilterRef.current,
          kinds: null,
          person_id: null,
          bucket: null,
          filter_field: null,
          filter_value: null,
          include_closed: includeClosed,
          include_entities: includeEntities,
        };
        setRegisterTab("all");
        if (nextStatus !== currentStatus) {
          setRegisterStatusFilter(nextStatus);
        }
        setFilter((prev) => ({
          ...prev,
          person_id: null,
          bucket: null,
          filter_field: null,
          filter_value: null,
          include_closed: includeClosed,
          include_entities: includeEntities,
        }));
        armHighlightedRow(hit.record_id);
        selectedRowIdRef.current = hit.record_id;
        setSelectedRowId(hit.record_id);
        setSelectedRowOverride(null);
        navigateToScreen("register", { accountsFilterOverride: nextBackendFilter });
        return;
      }
      clearHighlightedRow();
      selectedRowIdRef.current = null;
      setSelectedRowId(null);
      setSelectedRowOverride(null);
      if (hit.table === "person") {
        const nextBackendFilter: RegisterFilterDto = {
          ...accountsBackendFilterRef.current,
          person_id: hit.record_id,
        };
        setFilter((prev) => ({ ...prev, person_id: hit.record_id }));
        navigateToScreen("register", { accountsFilterOverride: nextBackendFilter });
        return;
      }
      const targetScreen = SEARCH_TABLE_TO_SCREEN[hit.table];
      if (targetScreen) {
        if (targetScreen === "register") {
          navigateToScreen(targetScreen);
          return;
        }
        setFilter((prev) => ({ ...prev, person_id: null }));
        if (hit.table === "property") {
          propertiesIncludeClosedRef.current = true;
          setPropertiesStatusFilter("all");
        }
        if (hit.table === "policy") {
          setPoliciesStatusFilter("all");
        }
        if (hit.table === "signup_bonus") {
          const routeBonusKind = (kind: string | undefined) => {
            let bonusScreen: ActiveScreen = targetScreen;
            if (kind === "checking" || kind === "savings" || kind === "cash" || kind === "gift_card") {
              bonusScreen = "bank-accounts";
              cashIncludeClosedRef.current = true;
              setCashStatusFilter("all");
            } else if (
              kind === "brokerage" ||
              kind === "crypto_exchange" ||
              kind === "crypto_wallet" ||
              kind === "receivable" ||
              kind === "expected_inflow" ||
              kind === "other_asset"
            ) {
              bonusScreen = "investments";
              investmentsIncludeClosedRef.current = true;
              setInvestmentsStatusFilter("all");
            } else if (kind === "retirement") {
              bonusScreen = "retirement";
              retirementIncludeClosedRef.current = true;
              setRetirementStatusFilter("all");
            } else if (kind === "education") {
              bonusScreen = "education";
              educationIncludeClosedRef.current = true;
              setEducationStatusFilter("all");
            } else {
              cardsIncludeClosedRef.current = true;
              setCardsStatusFilter("all");
            }
            navigateToScreen(bonusScreen, { searchHit: { ...hit } });
          };

          const matchedBonus = data.signupBonuses.find((b) => b.id === hit.record_id);
          if (matchedBonus) {
            routeBonusKind(matchedBonus.account_kind);
            return;
          }
          const gen = sessionGenRef.current;
          const selectSeq = (searchSelectSeqRef.current += 1);
          void client
            .getSignupBonus(hit.record_id)
            .then((bonus) => {
              if (sessionGenRef.current !== gen || searchSelectSeqRef.current !== selectSeq) {
                return;
              }
              routeBonusKind(bonus.account_kind);
            })
            .catch((err) => {
              if (sessionGenRef.current !== gen || searchSelectSeqRef.current !== selectSeq) {
                return;
              }
              if (normalizeIpcError(err).code === "locked") {
                handleLockedError();
                return;
              }
              routeBonusKind(undefined);
            });
          return;
        }
        navigateToScreen(targetScreen, { searchHit: { ...hit } });
      }
    },
    [armHighlightedRow, clearHighlightedRow, client, data.signupBonuses, handleLockedError, navigateToScreen, setRegisterStatusFilter],
  );

  const handleChangeBudgetMonth = useCallback((y: number, m: number) => {
    setBudgetMonth({ year: y, month: m });
  }, []);

  const setLastNotificationSync: Dispatch<SetStateAction<NotificationSyncDto | null>> = useCallback(
    (sync) => {
      dispatchData({ type: "SET_NOTIFICATION_SYNC", sync });
    },
    [],
  );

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
    (status: BookStatusDto, opts?: { newlyCreated?: boolean }) => {
      const startScreen = normalizeStartScreen(settingsRef.current.default_start_screen);
      const nextStatusDefault = normalizeAccountStatusDefault(
        settingsRef.current.default_account_status,
      );
      userNavigatedRef.current = false;
      sessionGenRef.current += 1;
      resetFetchTracking();
      selectedRowIdRef.current = null;
      setSelectedRowId(null);
      setSelectedRowOverride(null);
      bookUnlockedRef.current = status.unlocked;
      applyDefaultAccountStatusToAll(nextStatusDefault);
      setBookStatus(status);
      if (status.path) {
        setLastPath(status.path);
      }
      if (status.host_url) {
        setLastHostUrl(status.host_url);
      }
      setSetupWizardOpen(Boolean(opts?.newlyCreated));
      screenRef.current = startScreen;
      setScreen(startScreen);
    },
    [applyDefaultAccountStatusToAll, resetFetchTracking],
  );

  const openSetupWizard = useCallback(() => {
    setSetupWizardOpen(true);
  }, []);

  const finishSetupWizard = useCallback(() => {
    setSetupWizardOpen(false);
    markDirty();
    navigateToScreen("budget");
  }, [markDirty, navigateToScreen]);

  const dismissLockCurtain = useCallback(() => {
    setLockCurtain(null);
  }, []);

  return {
    bookStatus,
    lastPath,
    lastHostUrl,
    screen,
    registerTab,
    setRegisterTab,
    registerStatusFilter,
    setRegisterStatusFilter,
    cardsStatusFilter,
    setCardsStatusFilter,
    cashStatusFilter,
    setCashStatusFilter,
    investmentsStatusFilter,
    setInvestmentsStatusFilter,
    retirementStatusFilter,
    setRetirementStatusFilter,
    educationStatusFilter,
    setEducationStatusFilter,
    loansStatusFilter,
    setLoansStatusFilter,
    propertiesStatusFilter,
    setPropertiesStatusFilter,
    policiesStatusFilter,
    setPoliciesStatusFilter,
    filter,
    setFilter,
    isRegisterFiltered,
    coreLoaded: data.coreLoaded,
    navCounts: data.navCounts,
    isAreaFresh,
    isScreenLoaded,
    people: data.people,
    reviewData: data.reviewData,
    accountsView: data.accountsView,
    investmentsView: data.investmentsView,
    currencies: data.currencies,
    quotes: data.quotes,
    retirementView: data.retirementView,
    subtypes: data.subtypes,
    benefits: data.benefits,
    educationOverview: data.educationOverview,
    signupBonuses: data.signupBonuses,
    loansView: data.loansView,
    propertiesView: data.propertiesView,
    netWorthFilter,
    setNetWorthFilter,
    netWorthOverview: data.netWorthOverview,
    policies: data.policies,
    vehicles: data.vehicles,
    cardsView: data.cardsView,
    cashView: data.cashView,
    effectiveBudgetYm,
    budgetView: data.budgetView,
    effectiveContributionYear,
    setContributionTaxYear,
    contributionsOverview: data.contributionsOverview,
    taxYears: data.taxYears,
    pinnedLinks: data.pinnedLinks,
    loyaltyPrograms: data.loyaltyPrograms,
    loyaltyActivities: data.loyaltyActivities,
    identityDocuments: data.identityDocuments,
    creditScores: data.creditScores,
    latestCreditScores: data.latestCreditScores,
    agendaView: data.agendaView,
    lastNotificationSync: data.lastNotificationSync,
    setLastNotificationSync,
    customColumnDefs: data.customColumnDefs,
    customColumnValues: data.customColumnValues,
    accountAttachmentsMeta: data.accountAttachmentsMeta,
    exportableRegisters: data.exportableRegisters,
    selectedRow,
    clearSelectedRow,
    handleSelectedRowUpdated,
    highlightedRowId,
    addPersonOpen,
    setAddPersonOpen,
    addAccountOpen,
    setAddAccountOpen,
    customColumnsOpen,
    setCustomColumnsOpen,
    attachmentTarget,
    setAttachmentTarget,
    setupWizardOpen,
    openSetupWizard,
    finishSetupWizard,
    refreshBackupExport,
    refreshAgenda,
    applyBookSettingsSummary,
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
    handleDrawerBalanceSaved,
    handleRegisterUndoApplied,
    handleRegisterCustomValueSaved,
    undoCount: undoStack.length,
    undoTopLabel: undoStack.length > 0 ? (undoStack[undoStack.length - 1] ?? null) : null,
    navigateToScreen,
    handleSelectRow,
    handleOpenCustomColumns,
    handleOpenAttachments,
    handleOpenRowAttachmentsFromDrawer,
    handleSearchHitSelect,
    searchTarget,
    searchNavigationId,
    handleChangeBudgetMonth,
    handleRetryDisconnected,
    handleChangeHost,
    handleKeychainCleared,
    handleBookUnlocked,
  };
}
