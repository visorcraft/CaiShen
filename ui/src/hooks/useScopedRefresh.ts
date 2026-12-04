import { useCallback, useRef, useState, type Dispatch, type MutableRefObject } from "react";
import { buildAgendaNotificationLabels } from "@/i18n/fieldLabels";
import type { StaticMessageId } from "@/i18n/keys";
import type { CaiShenClient } from "@/ipc/client";
import type {
  AccountsViewDto,
  BookStatusDto,
  NetWorthFilterDto,
  RegisterFilterDto,
} from "@/ipc/types";
import {
  ALL_DATA_AREAS,
  serializeAccountsBackendFilter,
  serializeNetWorthFilter,
  type ActiveScreen,
  type DataArea,
} from "./appDefaults";
import type { BookDataAction } from "./useBookDataStore";

interface PendingAccountsDep {
  filterKey: string;
  seq: number;
  promise: Promise<AccountsViewDto>;
}

function optionalAccountsPromise(dep: PendingAccountsDep | null): Promise<AccountsViewDto | null> {
  return dep ? dep.promise : Promise.resolve(null);
}

export interface UseScopedRefreshOptions {
  client: CaiShenClient;
  dispatchData: Dispatch<BookDataAction>;
  sessionGenRef: MutableRefObject<number>;
  accountsBackendFilterRef: MutableRefObject<RegisterFilterDto>;
  netWorthFilterRef: MutableRefObject<NetWorthFilterDto>;
  cardsIncludeClosedRef: MutableRefObject<boolean>;
  cashIncludeClosedRef: MutableRefObject<boolean>;
  investmentsIncludeClosedRef: MutableRefObject<boolean>;
  retirementIncludeClosedRef: MutableRefObject<boolean>;
  educationIncludeClosedRef: MutableRefObject<boolean>;
  loansIncludeClosedRef: MutableRefObject<boolean>;
  propertiesIncludeClosedRef: MutableRefObject<boolean>;
  effectiveBudgetYmRef: MutableRefObject<{ year: number; month: number }>;
  effectiveContributionYearRef: MutableRefObject<number>;
  tRef: MutableRefObject<(id: StaticMessageId) => string>;
  onCoreStatusValid: (status: BookStatusDto) => void;
  onCoreStatusInvalid: (status: BookStatusDto) => void;
  onFetchError: (err: unknown) => void;
  onClearGlobalError: () => void;
}

export interface UseScopedRefreshResult {
  lastFetchedAccountsFilterKeyRef: MutableRefObject<string | null>;
  lastFetchedNetWorthKeyRef: MutableRefObject<string | null>;
  lastFetchedCardsClosedRef: MutableRefObject<boolean | null>;
  lastFetchedCashClosedRef: MutableRefObject<boolean | null>;
  lastFetchedInvestmentsClosedRef: MutableRefObject<boolean | null>;
  lastFetchedRetirementClosedRef: MutableRefObject<boolean | null>;
  lastFetchedLoansClosedRef: MutableRefObject<boolean | null>;
  lastFetchedPropertiesClosedRef: MutableRefObject<boolean | null>;
  lastFetchedBudgetKeyRef: MutableRefObject<string | null>;
  lastFetchedContribYearRef: MutableRefObject<number | null>;
  resetFetchTracking: () => void;
  markDirty: (areas?: readonly DataArea[]) => void;
  markDirtyExcept: (...keepClean: DataArea[]) => void;
  needsLoad: (area: DataArea, force?: boolean) => boolean;
  isAreaLoaded: (area: DataArea) => boolean;
  isAreaFresh: (area: DataArea) => boolean;
  isScreenLoaded: (screen: ActiveScreen) => boolean;
  refreshNavCounts: () => Promise<void>;
  refreshAccounts: (filterOverride?: RegisterFilterDto) => Promise<void>;
  refreshRegisterMeta: () => Promise<void>;
  refreshAgenda: () => Promise<void>;
  refreshNetWorth: (filterOverride?: NetWorthFilterDto) => Promise<void>;
  refreshCardsOnly: (includeClosedOverride?: boolean) => Promise<void>;
  refreshCashOnly: (includeClosedOverride?: boolean) => Promise<void>;
  refreshInvestmentsOnly: (includeClosedOverride?: boolean) => Promise<void>;
  refreshRetirementOnly: (includeClosedOverride?: boolean) => Promise<void>;
  refreshLoansOnly: (includeClosedOverride?: boolean) => Promise<void>;
  refreshPropertiesOnly: (includeClosedOverride?: boolean) => Promise<void>;
  refreshBudget: (opts?: { ym?: { year: number; month: number }; includeDeps?: boolean }) => Promise<void>;
  refreshContributions: (opts?: { year?: number; includeDeps?: boolean }) => Promise<void>;
  refreshBackupExport: () => Promise<void>;
  refreshScreen: (
    targetScreen: ActiveScreen,
    opts?: {
      force?: boolean;
      includeCore?: boolean;
      knownStatus?: BookStatusDto;
      accountsFilterOverride?: RegisterFilterDto;
    },
  ) => Promise<void>;
  runBackgroundNotificationSync: () => Promise<void>;
}

/**
 * Coordinates per-area and shared-entity sequence-guarded scoped fetches.
 * Every fetcher checks `(sessionGen, seq)` before committing state so stale or
 * pre-lock responses are always dropped, and rolls back filter tracking keys on
 * transient errors so views never wedge on stale data.
 */
export function useScopedRefresh({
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
  onCoreStatusValid,
  onCoreStatusInvalid,
  onFetchError,
  onClearGlobalError,
}: UseScopedRefreshOptions): UseScopedRefreshResult {
  const seqRef = useRef<Record<string, number>>({});
  const loadedAreasRef = useRef<Set<DataArea>>(new Set());
  const [loadedAreasState, setLoadedAreasState] = useState<ReadonlySet<DataArea>>(() => new Set());
  const dirtyAreasRef = useRef<Set<DataArea>>(new Set());
  const lastFetchedAccountsFilterKeyRef = useRef<string | null>(null);
  const lastFetchedNetWorthKeyRef = useRef<string | null>(null);
  const lastFetchedCardsClosedRef = useRef<boolean | null>(null);
  const lastFetchedCashClosedRef = useRef<boolean | null>(null);
  const lastFetchedInvestmentsClosedRef = useRef<boolean | null>(null);
  const lastFetchedRetirementClosedRef = useRef<boolean | null>(null);
  const lastFetchedLoansClosedRef = useRef<boolean | null>(null);
  const lastFetchedPropertiesClosedRef = useRef<boolean | null>(null);
  const lastFetchedBudgetKeyRef = useRef<string | null>(null);
  const lastFetchedContribYearRef = useRef<number | null>(null);

  const nextSeq = useCallback((key: string): number => {
    const next = (seqRef.current[key] ?? 0) + 1;
    seqRef.current[key] = next;
    return next;
  }, []);

  const isCurrent = useCallback(
    (key: string, gen: number, seq: number): boolean => {
      return sessionGenRef.current === gen && seqRef.current[key] === seq;
    },
    [sessionGenRef],
  );

  const resetFetchTracking = useCallback(() => {
    seqRef.current = {};
    loadedAreasRef.current.clear();
    setLoadedAreasState((prev) => (prev.size === 0 ? prev : new Set()));
    dirtyAreasRef.current.clear();
    lastFetchedAccountsFilterKeyRef.current = null;
    lastFetchedNetWorthKeyRef.current = null;
    lastFetchedCardsClosedRef.current = null;
    lastFetchedCashClosedRef.current = null;
    lastFetchedInvestmentsClosedRef.current = null;
    lastFetchedRetirementClosedRef.current = null;
    lastFetchedLoansClosedRef.current = null;
    lastFetchedPropertiesClosedRef.current = null;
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

  const isAreaLoaded = useCallback((area: DataArea): boolean => {
    return loadedAreasRef.current.has(area);
  }, []);

  const isAreaFresh = useCallback((area: DataArea): boolean => {
    return loadedAreasRef.current.has(area) && !dirtyAreasRef.current.has(area);
  }, []);

  const markClean = useCallback((...areas: DataArea[]) => {
    let added = false;
    for (const area of areas) {
      if (!loadedAreasRef.current.has(area)) {
        loadedAreasRef.current.add(area);
        added = true;
      }
      dirtyAreasRef.current.delete(area);
    }
    if (added) {
      setLoadedAreasState((prev) => {
        let changed = false;
        const next = new Set(prev);
        for (const area of areas) {
          if (!next.has(area)) {
            next.add(area);
            changed = true;
          }
        }
        return changed ? next : prev;
      });
    }
  }, []);

  const isScreenLoaded = useCallback(
    (targetScreen: ActiveScreen): boolean => {
      if (targetScreen === "register") {
        return loadedAreasState.has("accounts");
      }
      return loadedAreasState.has(targetScreen);
    },
    [loadedAreasState],
  );

  const handleScopedError = useCallback(
    (err: unknown, key: string, gen: number, seq: number) => {
      if (!isCurrent(key, gen, seq)) {
        return;
      }
      // Mark the area settled in UI state so a failed initial load does not trap the screen
      // in an infinite loading skeleton (while leaving loadedAreasRef unset so retries still fire).
      if ((ALL_DATA_AREAS as readonly string[]).includes(key)) {
        const area = key as DataArea;
        setLoadedAreasState((prev) => {
          if (prev.has(area)) {
            return prev;
          }
          const next = new Set(prev);
          next.add(area);
          return next;
        });
      }
      onFetchError(err);
    },
    [isCurrent, onFetchError],
  );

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
    [accountsBackendFilterRef, client, needsLoad, nextSeq],
  );

  const resolveOptionalAccountsDep = useCallback(
    (dep: PendingAccountsDep | null, accounts: AccountsViewDto | null, gen: number): AccountsViewDto | undefined => {
      if (dep && accounts && isCurrent("accounts", gen, dep.seq)) {
        lastFetchedAccountsFilterKeyRef.current = dep.filterKey;
        markClean("accounts");
        return accounts;
      }
      return undefined;
    },
    [isCurrent, markClean],
  );

  const refreshCore = useCallback(
    async (opts?: { knownStatus?: BookStatusDto }): Promise<boolean> => {
      const gen = sessionGenRef.current;
      const seq = nextSeq("core");
      const currSeq = nextSeq("entity:currencies");
      const subSeq = nextSeq("entity:subtypes");
      const navSeq = nextSeq("entity:nav-counts");
      try {
        const [status, peopleList, currencyList, subtypeList, navCounts] = await Promise.all([
          opts?.knownStatus ? Promise.resolve(opts.knownStatus) : client.bookStatus(),
          client.listPeople(),
          client.listCurrencies(),
          client.listAccountSubtypes(),
          client.getNavCounts(),
        ]);
        if (!isCurrent("core", gen, seq)) {
          return false;
        }
        if (!status.unlocked || status.disconnected) {
          onCoreStatusInvalid(status);
          return false;
        }
        onCoreStatusValid(status);
        dispatchData({
          type: "SET_CORE",
          people: peopleList,
          currencies: isCurrent("entity:currencies", gen, currSeq) ? currencyList : undefined,
          subtypes: isCurrent("entity:subtypes", gen, subSeq) ? subtypeList : undefined,
          navCounts: isCurrent("entity:nav-counts", gen, navSeq) ? navCounts : undefined,
        });
        markClean("core");
        onClearGlobalError();
        return true;
      } catch (err) {
        handleScopedError(err, "core", gen, seq);
        return false;
      }
    },
    [
      client,
      dispatchData,
      handleScopedError,
      isCurrent,
      markClean,
      nextSeq,
      onClearGlobalError,
      onCoreStatusInvalid,
      onCoreStatusValid,
      sessionGenRef,
    ],
  );

  const refreshNavCounts = useCallback(async () => {
    const gen = sessionGenRef.current;
    const navSeq = nextSeq("entity:nav-counts");
    try {
      const navCounts = await client.getNavCounts();
      if (!isCurrent("entity:nav-counts", gen, navSeq)) {
        return;
      }
      dispatchData({ type: "SET_NAV_COUNTS", navCounts });
    } catch {
      // Silent sidebar count refresh must never interrupt foreground UI.
    }
  }, [client, dispatchData, isCurrent, nextSeq, sessionGenRef]);

  const refreshNeedsReview = useCallback(async () => {
    const gen = sessionGenRef.current;
    const seq = nextSeq("needs-review");
    try {
      const review = await client.needsReview();
      if (!isCurrent("needs-review", gen, seq)) {
        return;
      }
      dispatchData({ type: "SET_NEEDS_REVIEW", reviewData: review });
      markClean("needs-review");
      onClearGlobalError();
    } catch (err) {
      handleScopedError(err, "needs-review", gen, seq);
    }
  }, [client, dispatchData, handleScopedError, isCurrent, markClean, nextSeq, onClearGlobalError, sessionGenRef]);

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
        dispatchData({ type: "SET_ACCOUNTS", accountsView: accounts });
        lastFetchedAccountsFilterKeyRef.current = filterKey;
        markClean("accounts");
        onClearGlobalError();
      } catch (err) {
        if (isCurrent("accounts", gen, seq)) {
          lastFetchedAccountsFilterKeyRef.current = null;
          markDirty(["accounts"]);
        }
        handleScopedError(err, "accounts", gen, seq);
      }
    },
    [
      accountsBackendFilterRef,
      client,
      dispatchData,
      handleScopedError,
      isCurrent,
      markClean,
      markDirty,
      nextSeq,
      onClearGlobalError,
      sessionGenRef,
    ],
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
      dispatchData({
        type: "SET_REGISTER_META",
        customColumnDefs: customDefsList,
        customColumnValues: accountCustomVals,
        accountAttachmentsMeta: accountAttMetaList,
      });
      markClean("register-meta");
      onClearGlobalError();
    } catch (err) {
      handleScopedError(err, "register-meta", gen, seq);
    }
  }, [client, dispatchData, handleScopedError, isCurrent, markClean, nextSeq, onClearGlobalError, sessionGenRef]);

  const runBackgroundNotificationSync = useCallback(async () => {
    const gen = sessionGenRef.current;
    const seq = nextSeq("notif-sync");
    try {
      const notifLabels = buildAgendaNotificationLabels(tRef.current);
      const notifSync = await client.syncAgendaNotifications(null, notifLabels);
      if (!isCurrent("notif-sync", gen, seq)) {
        return;
      }
      dispatchData({ type: "SET_NOTIFICATION_SYNC", sync: notifSync });
    } catch {
      // Background OS notification sync must never interrupt or block foreground UI.
    }
  }, [client, dispatchData, isCurrent, nextSeq, sessionGenRef, tRef]);

  const refreshAgenda = useCallback(async () => {
    const gen = sessionGenRef.current;
    const seq = nextSeq("agenda");
    const subSeq = nextSeq("entity:signup-bonuses");
    try {
      const [agendaData, signupBonuses] = await Promise.all([
        client.getAgenda(),
        client.listSignupBonuses(),
      ]);
      if (!isCurrent("agenda", gen, seq)) {
        return;
      }
      dispatchData({
        type: "SET_AGENDA",
        agendaView: agendaData,
        signupBonuses: isCurrent("entity:signup-bonuses", gen, subSeq) ? signupBonuses : undefined,
      });
      markClean("agenda");
      onClearGlobalError();
    } catch (err) {
      handleScopedError(err, "agenda", gen, seq);
    }
  }, [client, dispatchData, handleScopedError, isCurrent, markClean, nextSeq, onClearGlobalError, sessionGenRef]);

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
        dispatchData({ type: "SET_NET_WORTH", netWorthOverview: netWorth });
        lastFetchedNetWorthKeyRef.current = filterKey;
        markClean("net-worth");
        onClearGlobalError();
      } catch (err) {
        if (isCurrent("net-worth", gen, seq)) {
          lastFetchedNetWorthKeyRef.current = null;
          markDirty(["net-worth"]);
        }
        handleScopedError(err, "net-worth", gen, seq);
      }
    },
    [
      client,
      dispatchData,
      handleScopedError,
      isCurrent,
      markClean,
      markDirty,
      netWorthFilterRef,
      nextSeq,
      onClearGlobalError,
      sessionGenRef,
    ],
  );

  const refreshInvestmentsOnly = useCallback(
    async (includeClosedOverride?: boolean) => {
      const includeClosed = includeClosedOverride ?? investmentsIncludeClosedRef.current;
      const gen = sessionGenRef.current;
      const invSeq = nextSeq("entity:investments");
      lastFetchedInvestmentsClosedRef.current = includeClosed;
      try {
        const investments = await client.listInvestments({ include_closed: includeClosed });
        if (!isCurrent("entity:investments", gen, invSeq)) {
          return;
        }
        dispatchData({ type: "SET_INVESTMENTS_VIEW", investmentsView: investments });
        lastFetchedInvestmentsClosedRef.current = includeClosed;
        onClearGlobalError();
      } catch (err) {
        if (isCurrent("entity:investments", gen, invSeq)) {
          lastFetchedInvestmentsClosedRef.current = null;
          markDirty(["investments"]);
        }
        handleScopedError(err, "entity:investments", gen, invSeq);
      }
    },
    [
      client,
      dispatchData,
      handleScopedError,
      investmentsIncludeClosedRef,
      isCurrent,
      markDirty,
      nextSeq,
      onClearGlobalError,
      sessionGenRef,
    ],
  );

  const refreshInvestments = useCallback(async () => {
    const includeClosed = investmentsIncludeClosedRef.current;
    const gen = sessionGenRef.current;
    const seq = nextSeq("investments");
    const invSeq = nextSeq("entity:investments");
    const currSeq = nextSeq("entity:currencies");
    const subSeq = nextSeq("entity:signup-bonuses");
    lastFetchedInvestmentsClosedRef.current = includeClosed;
    try {
      const [investments, currencyList, quoteList, signupBonuses] = await Promise.all([
        client.listInvestments({ include_closed: includeClosed }),
        client.listCurrencies(),
        client.listQuotes(),
        client.listSignupBonuses(),
      ]);
      if (!isCurrent("investments", gen, seq)) {
        return;
      }
      if (isCurrent("entity:investments", gen, invSeq)) {
        dispatchData({
          type: "SET_INVESTMENTS",
          investmentsView: investments,
          currencies: isCurrent("entity:currencies", gen, currSeq) ? currencyList : undefined,
          quotes: quoteList,
          signupBonuses: isCurrent("entity:signup-bonuses", gen, subSeq) ? signupBonuses : undefined,
        });
        lastFetchedInvestmentsClosedRef.current = includeClosed;
      }
      markClean("investments");
      onClearGlobalError();
    } catch (err) {
      if (isCurrent("entity:investments", gen, invSeq)) {
        lastFetchedInvestmentsClosedRef.current = null;
      }
      handleScopedError(err, "investments", gen, seq);
    }
  }, [
    client,
    dispatchData,
    handleScopedError,
    investmentsIncludeClosedRef,
    isCurrent,
    markClean,
    nextSeq,
    onClearGlobalError,
    sessionGenRef,
  ]);

  const refreshRetirementOnly = useCallback(
    async (includeClosedOverride?: boolean) => {
      const includeClosed = includeClosedOverride ?? retirementIncludeClosedRef.current;
      const gen = sessionGenRef.current;
      const retSeq = nextSeq("entity:retirement");
      lastFetchedRetirementClosedRef.current = includeClosed;
      try {
        const retirement = await client.listRetirementAndEducation({
          include_closed: includeClosed,
        });
        if (!isCurrent("entity:retirement", gen, retSeq)) {
          return;
        }
        dispatchData({ type: "SET_RETIREMENT_VIEW", retirementView: retirement });
        lastFetchedRetirementClosedRef.current = includeClosed;
        if (includeClosed !== retirementIncludeClosedRef.current) {
          markDirty(["retirement"]);
        }
        if (includeClosed !== educationIncludeClosedRef.current) {
          markDirty(["education"]);
        }
        onClearGlobalError();
      } catch (err) {
        if (isCurrent("entity:retirement", gen, retSeq)) {
          lastFetchedRetirementClosedRef.current = null;
          markDirty(["retirement", "education"]);
        }
        handleScopedError(err, "entity:retirement", gen, retSeq);
      }
    },
    [
      client,
      dispatchData,
      educationIncludeClosedRef,
      handleScopedError,
      isCurrent,
      markDirty,
      nextSeq,
      onClearGlobalError,
      retirementIncludeClosedRef,
      sessionGenRef,
    ],
  );

  const refreshRetirement = useCallback(async () => {
    const includeClosed = retirementIncludeClosedRef.current;
    const gen = sessionGenRef.current;
    const seq = nextSeq("retirement");
    const retSeq = nextSeq("entity:retirement");
    const subSeq = nextSeq("entity:subtypes");
    const bonusSeq = nextSeq("entity:signup-bonuses");
    const accDep = startOptionalAccountsDep();
    lastFetchedRetirementClosedRef.current = includeClosed;
    try {
      const [retirement, subtypeList, signupBonuses, accounts] = await Promise.all([
        client.listRetirementAndEducation({ include_closed: includeClosed }),
        client.listAccountSubtypes(),
        client.listSignupBonuses(),
        optionalAccountsPromise(accDep),
      ]);
      if (!isCurrent("retirement", gen, seq)) {
        return;
      }
      if (isCurrent("entity:retirement", gen, retSeq)) {
        dispatchData({
          type: "SET_RETIREMENT",
          retirementView: retirement,
          subtypes: isCurrent("entity:subtypes", gen, subSeq) ? subtypeList : undefined,
          signupBonuses: isCurrent("entity:signup-bonuses", gen, bonusSeq)
            ? signupBonuses
            : undefined,
          accountsView: resolveOptionalAccountsDep(accDep, accounts, gen),
        });
        lastFetchedRetirementClosedRef.current = includeClosed;
        if (includeClosed !== educationIncludeClosedRef.current) {
          markDirty(["education"]);
        }
      }
      markClean("retirement");
      onClearGlobalError();
    } catch (err) {
      if (isCurrent("entity:retirement", gen, retSeq)) {
        lastFetchedRetirementClosedRef.current = null;
      }
      handleScopedError(err, "retirement", gen, seq);
    }
  }, [
    client,
    dispatchData,
    educationIncludeClosedRef,
    handleScopedError,
    isCurrent,
    markClean,
    markDirty,
    nextSeq,
    onClearGlobalError,
    resolveOptionalAccountsDep,
    retirementIncludeClosedRef,
    sessionGenRef,
    startOptionalAccountsDep,
  ]);

  const refreshEducation = useCallback(async () => {
    const includeClosed = educationIncludeClosedRef.current;
    const gen = sessionGenRef.current;
    const seq = nextSeq("education");
    const retSeq = nextSeq("entity:retirement");
    const subSeq = nextSeq("entity:subtypes");
    const bonusSeq = nextSeq("entity:signup-bonuses");
    const accDep = startOptionalAccountsDep();
    lastFetchedRetirementClosedRef.current = includeClosed;
    try {
      const [retirement, subtypeList, educationOverview, signupBonuses, accounts] =
        await Promise.all([
          client.listRetirementAndEducation({ include_closed: includeClosed }),
          client.listAccountSubtypes(),
          client.getEducationOverview(),
          client.listSignupBonuses(),
          optionalAccountsPromise(accDep),
        ]);
      if (!isCurrent("education", gen, seq)) {
        return;
      }
      if (isCurrent("entity:retirement", gen, retSeq)) {
        dispatchData({
          type: "SET_EDUCATION",
          retirementView: retirement,
          subtypes: isCurrent("entity:subtypes", gen, subSeq) ? subtypeList : undefined,
          educationOverview,
          signupBonuses: isCurrent("entity:signup-bonuses", gen, bonusSeq)
            ? signupBonuses
            : undefined,
          accountsView: resolveOptionalAccountsDep(accDep, accounts, gen),
        });
        lastFetchedRetirementClosedRef.current = includeClosed;
        if (includeClosed !== retirementIncludeClosedRef.current) {
          markDirty(["retirement"]);
        }
      }
      markClean("education");
      onClearGlobalError();
    } catch (err) {
      if (isCurrent("entity:retirement", gen, retSeq)) {
        lastFetchedRetirementClosedRef.current = null;
      }
      handleScopedError(err, "education", gen, seq);
    }
  }, [
    client,
    dispatchData,
    educationIncludeClosedRef,
    handleScopedError,
    isCurrent,
    markClean,
    markDirty,
    nextSeq,
    onClearGlobalError,
    resolveOptionalAccountsDep,
    retirementIncludeClosedRef,
    sessionGenRef,
    startOptionalAccountsDep,
  ]);

  const refreshBenefits = useCallback(async () => {
    const gen = sessionGenRef.current;
    const seq = nextSeq("benefits");
    try {
      const benefitsList = await client.listBenefitsRecords();
      if (!isCurrent("benefits", gen, seq)) {
        return;
      }
      dispatchData({ type: "SET_BENEFITS", benefits: benefitsList });
      markClean("benefits");
      onClearGlobalError();
    } catch (err) {
      handleScopedError(err, "benefits", gen, seq);
    }
  }, [client, dispatchData, handleScopedError, isCurrent, markClean, nextSeq, onClearGlobalError, sessionGenRef]);

  const refreshLoansOnly = useCallback(
    async (includeClosedOverride?: boolean) => {
      const includeClosed = includeClosedOverride ?? loansIncludeClosedRef.current;
      const gen = sessionGenRef.current;
      const loanSeq = nextSeq("entity:loans");
      lastFetchedLoansClosedRef.current = includeClosed;
      try {
        const loans = await client.listLoans({ include_closed: includeClosed });
        if (!isCurrent("entity:loans", gen, loanSeq)) {
          return;
        }
        dispatchData({ type: "SET_LOANS_ONLY", loansView: loans });
        lastFetchedLoansClosedRef.current = includeClosed;
        onClearGlobalError();
      } catch (err) {
        if (isCurrent("entity:loans", gen, loanSeq)) {
          lastFetchedLoansClosedRef.current = null;
          markDirty(["assets-property"]);
        }
        handleScopedError(err, "entity:loans", gen, loanSeq);
      }
    },
    [
      client,
      dispatchData,
      handleScopedError,
      isCurrent,
      loansIncludeClosedRef,
      markDirty,
      nextSeq,
      onClearGlobalError,
      sessionGenRef,
    ],
  );

  const refreshPropertiesOnly = useCallback(
    async (includeClosedOverride?: boolean) => {
      const includeClosed = includeClosedOverride ?? propertiesIncludeClosedRef.current;
      const gen = sessionGenRef.current;
      const propSeq = nextSeq("entity:properties");
      lastFetchedPropertiesClosedRef.current = includeClosed;
      try {
        const properties = await client.listProperties({ include_closed: includeClosed });
        if (!isCurrent("entity:properties", gen, propSeq)) {
          return;
        }
        dispatchData({ type: "SET_PROPERTIES_ONLY", propertiesView: properties });
        lastFetchedPropertiesClosedRef.current = includeClosed;
        onClearGlobalError();
      } catch (err) {
        if (isCurrent("entity:properties", gen, propSeq)) {
          lastFetchedPropertiesClosedRef.current = null;
          markDirty(["assets-property"]);
        }
        handleScopedError(err, "entity:properties", gen, propSeq);
      }
    },
    [
      client,
      dispatchData,
      handleScopedError,
      isCurrent,
      markDirty,
      nextSeq,
      onClearGlobalError,
      propertiesIncludeClosedRef,
      sessionGenRef,
    ],
  );

  const refreshAssetsProperty = useCallback(async () => {
    const loansIncludeClosed = loansIncludeClosedRef.current;
    const propsIncludeClosed = propertiesIncludeClosedRef.current;
    const gen = sessionGenRef.current;
    const seq = nextSeq("assets-property");
    const loanSeq = nextSeq("entity:loans");
    const propSeq = nextSeq("entity:properties");
    const vehSeq = nextSeq("entity:vehicles");
    const polSeq = nextSeq("entity:policies");
    lastFetchedLoansClosedRef.current = loansIncludeClosed;
    lastFetchedPropertiesClosedRef.current = propsIncludeClosed;
    try {
      const [loans, properties, vehicleList, policyList] = await Promise.all([
        client.listLoans({ include_closed: loansIncludeClosed }),
        client.listProperties({ include_closed: propsIncludeClosed }),
        client.listVehicles(),
        client.listPolicies(),
      ]);
      if (!isCurrent("assets-property", gen, seq)) {
        return;
      }
      const loansValid = isCurrent("entity:loans", gen, loanSeq);
      const propsValid = isCurrent("entity:properties", gen, propSeq);
      if (loansValid) {
        dispatchData({
          type: "SET_ASSETS_PROPERTY",
          loansView: loans,
          propertiesView: propsValid ? properties : undefined,
          vehicles: isCurrent("entity:vehicles", gen, vehSeq) ? vehicleList : undefined,
          policies: isCurrent("entity:policies", gen, polSeq) ? policyList : undefined,
        });
        lastFetchedLoansClosedRef.current = loansIncludeClosed;
      } else if (propsValid) {
        dispatchData({ type: "SET_PROPERTIES_ONLY", propertiesView: properties });
      }
      if (propsValid) {
        lastFetchedPropertiesClosedRef.current = propsIncludeClosed;
      }
      markClean("assets-property");
      onClearGlobalError();
    } catch (err) {
      if (isCurrent("entity:loans", gen, loanSeq)) {
        lastFetchedLoansClosedRef.current = null;
      }
      if (isCurrent("entity:properties", gen, propSeq)) {
        lastFetchedPropertiesClosedRef.current = null;
      }
      handleScopedError(err, "assets-property", gen, seq);
    }
  }, [
    client,
    dispatchData,
    handleScopedError,
    isCurrent,
    loansIncludeClosedRef,
    markClean,
    nextSeq,
    onClearGlobalError,
    propertiesIncludeClosedRef,
    sessionGenRef,
  ]);

  const refreshInsurance = useCallback(async () => {
    const gen = sessionGenRef.current;
    const seq = nextSeq("insurance");
    const polSeq = nextSeq("entity:policies");
    const vehSeq = nextSeq("entity:vehicles");
    const propSeq = nextSeq("entity:properties");
    const accDep = startOptionalAccountsDep();
    try {
      const [policyList, vehicleList, properties, accounts] = await Promise.all([
        client.listPolicies(),
        client.listVehicles(),
        client.listProperties({ include_closed: false }),
        optionalAccountsPromise(accDep),
      ]);
      if (!isCurrent("insurance", gen, seq)) {
        return;
      }
      const propsValid = isCurrent("entity:properties", gen, propSeq);
      if (propsValid) {
        lastFetchedPropertiesClosedRef.current = false;
      }
      if (isCurrent("entity:policies", gen, polSeq)) {
        dispatchData({
          type: "SET_INSURANCE",
          policies: policyList,
          vehicles: isCurrent("entity:vehicles", gen, vehSeq) ? vehicleList : undefined,
          propertiesView: propsValid ? properties : undefined,
          accountsView: resolveOptionalAccountsDep(accDep, accounts, gen),
        });
      }
      markClean("insurance");
      onClearGlobalError();
    } catch (err) {
      handleScopedError(err, "insurance", gen, seq);
    }
  }, [
    client,
    dispatchData,
    handleScopedError,
    isCurrent,
    markClean,
    nextSeq,
    onClearGlobalError,
    resolveOptionalAccountsDep,
    sessionGenRef,
    startOptionalAccountsDep,
  ]);

  const refreshCardsOnly = useCallback(
    async (includeClosedOverride?: boolean) => {
      const includeClosed = includeClosedOverride ?? cardsIncludeClosedRef.current;
      const gen = sessionGenRef.current;
      const cardSeq = nextSeq("entity:cards");
      lastFetchedCardsClosedRef.current = includeClosed;
      try {
        const cards = await client.listCards({ include_closed: includeClosed });
        if (!isCurrent("entity:cards", gen, cardSeq)) {
          return;
        }
        dispatchData({ type: "SET_CARDS_ONLY", cardsView: cards });
        lastFetchedCardsClosedRef.current = includeClosed;
        onClearGlobalError();
      } catch (err) {
        if (isCurrent("entity:cards", gen, cardSeq)) {
          lastFetchedCardsClosedRef.current = null;
          markDirty(["credit-cards"]);
        }
        handleScopedError(err, "entity:cards", gen, cardSeq);
      }
    },
    [
      cardsIncludeClosedRef,
      client,
      dispatchData,
      handleScopedError,
      isCurrent,
      markDirty,
      nextSeq,
      onClearGlobalError,
      sessionGenRef,
    ],
  );

  const refreshCashOnly = useCallback(
    async (includeClosedOverride?: boolean) => {
      const includeClosed = includeClosedOverride ?? cashIncludeClosedRef.current;
      const gen = sessionGenRef.current;
      const cashSeq = nextSeq("entity:cash");
      lastFetchedCashClosedRef.current = includeClosed;
      try {
        const cashAccounts = await client.listCashAccounts({ include_closed: includeClosed });
        if (!isCurrent("entity:cash", gen, cashSeq)) {
          return;
        }
        dispatchData({ type: "SET_CASH_ONLY", cashView: cashAccounts });
        lastFetchedCashClosedRef.current = includeClosed;
        onClearGlobalError();
      } catch (err) {
        if (isCurrent("entity:cash", gen, cashSeq)) {
          lastFetchedCashClosedRef.current = null;
          markDirty(["bank-accounts"]);
        }
        handleScopedError(err, "entity:cash", gen, cashSeq);
      }
    },
    [
      cashIncludeClosedRef,
      client,
      dispatchData,
      handleScopedError,
      isCurrent,
      markDirty,
      nextSeq,
      onClearGlobalError,
      sessionGenRef,
    ],
  );

  const refreshCreditCards = useCallback(async () => {
    const cardsIncludeClosed = cardsIncludeClosedRef.current;
    const gen = sessionGenRef.current;
    const seq = nextSeq("credit-cards");
    const cardSeq = nextSeq("entity:cards");
    const bonusSeq = nextSeq("entity:signup-bonuses");
    const accDep = startOptionalAccountsDep();
    lastFetchedCardsClosedRef.current = cardsIncludeClosed;
    try {
      const [cards, signupBonuses, accounts] = await Promise.all([
        client.listCards({ include_closed: cardsIncludeClosed }),
        client.listSignupBonuses(),
        optionalAccountsPromise(accDep),
      ]);
      if (!isCurrent("credit-cards", gen, seq)) {
        return;
      }
      if (isCurrent("entity:cards", gen, cardSeq)) {
        dispatchData({
          type: "SET_CREDIT_CARDS",
          cardsView: cards,
          signupBonuses: isCurrent("entity:signup-bonuses", gen, bonusSeq)
            ? signupBonuses
            : undefined,
          accountsView: resolveOptionalAccountsDep(accDep, accounts, gen),
        });
        lastFetchedCardsClosedRef.current = cardsIncludeClosed;
      }
      markClean("credit-cards");
      onClearGlobalError();
    } catch (err) {
      if (isCurrent("entity:cards", gen, cardSeq)) {
        lastFetchedCardsClosedRef.current = null;
      }
      handleScopedError(err, "credit-cards", gen, seq);
    }
  }, [
    cardsIncludeClosedRef,
    client,
    dispatchData,
    handleScopedError,
    isCurrent,
    markClean,
    nextSeq,
    onClearGlobalError,
    resolveOptionalAccountsDep,
    sessionGenRef,
    startOptionalAccountsDep,
  ]);

  const refreshBankAccounts = useCallback(async () => {
    const cashIncludeClosed = cashIncludeClosedRef.current;
    const gen = sessionGenRef.current;
    const seq = nextSeq("bank-accounts");
    const cashSeq = nextSeq("entity:cash");
    const bonusSeq = nextSeq("entity:signup-bonuses");
    const accDep = startOptionalAccountsDep();
    lastFetchedCashClosedRef.current = cashIncludeClosed;
    try {
      const [cashAccounts, signupBonuses, accounts] = await Promise.all([
        client.listCashAccounts({ include_closed: cashIncludeClosed }),
        client.listSignupBonuses(),
        optionalAccountsPromise(accDep),
      ]);
      if (!isCurrent("bank-accounts", gen, seq)) {
        return;
      }
      if (isCurrent("entity:cash", gen, cashSeq)) {
        dispatchData({
          type: "SET_BANK_ACCOUNTS",
          cashView: cashAccounts,
          signupBonuses: isCurrent("entity:signup-bonuses", gen, bonusSeq)
            ? signupBonuses
            : undefined,
          accountsView: resolveOptionalAccountsDep(accDep, accounts, gen),
        });
        lastFetchedCashClosedRef.current = cashIncludeClosed;
      }
      markClean("bank-accounts");
      onClearGlobalError();
    } catch (err) {
      if (isCurrent("entity:cash", gen, cashSeq)) {
        lastFetchedCashClosedRef.current = null;
      }
      handleScopedError(err, "bank-accounts", gen, seq);
    }
  }, [
    cashIncludeClosedRef,
    client,
    dispatchData,
    handleScopedError,
    isCurrent,
    markClean,
    nextSeq,
    onClearGlobalError,
    resolveOptionalAccountsDep,
    sessionGenRef,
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
        opts?.includeDeps && (needsLoad("assets-property") || needsLoad("insurance")),
      );
      const propSeq = fetchPropsAndPolicies ? nextSeq("entity:properties") : 0;
      const polSeq = fetchPropsAndPolicies ? nextSeq("entity:policies") : 0;
      try {
        const [budget, accounts, properties, policyList] = await Promise.all([
          client.getBudgetView(ym.year, ym.month),
          optionalAccountsPromise(accDep),
          fetchPropsAndPolicies ? client.listProperties({ include_closed: false }) : Promise.resolve(null),
          fetchPropsAndPolicies ? client.listPolicies() : Promise.resolve(null),
        ]);
        if (!isCurrent("budget", gen, seq)) {
          return;
        }
        const propsValid = Boolean(properties && isCurrent("entity:properties", gen, propSeq));
        if (propsValid) {
          lastFetchedPropertiesClosedRef.current = false;
        }
        dispatchData({
          type: "SET_BUDGET",
          budgetView: budget,
          accountsView: resolveOptionalAccountsDep(accDep, accounts, gen),
          propertiesView: propsValid ? (properties ?? undefined) : undefined,
          policies:
            policyList && isCurrent("entity:policies", gen, polSeq) ? policyList : undefined,
        });
        lastFetchedBudgetKeyRef.current = key;
        markClean("budget");
        onClearGlobalError();
      } catch (err) {
        if (isCurrent("budget", gen, seq)) {
          lastFetchedBudgetKeyRef.current = null;
          markDirty(["budget"]);
        }
        handleScopedError(err, "budget", gen, seq);
      }
    },
    [
      client,
      dispatchData,
      effectiveBudgetYmRef,
      handleScopedError,
      isCurrent,
      markClean,
      markDirty,
      needsLoad,
      nextSeq,
      onClearGlobalError,
      resolveOptionalAccountsDep,
      sessionGenRef,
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
          optionalAccountsPromise(accDep),
          fetchSubtypes ? client.listAccountSubtypes() : Promise.resolve(null),
        ]);
        if (!isCurrent("contributions", gen, seq)) {
          return;
        }
        dispatchData({
          type: "SET_CONTRIBUTIONS",
          contributionsOverview: contributions,
          accountsView: resolveOptionalAccountsDep(accDep, accounts, gen),
          subtypes:
            subtypeList && isCurrent("entity:subtypes", gen, subSeq) ? subtypeList : undefined,
        });
        lastFetchedContribYearRef.current = yr;
        markClean("contributions");
        onClearGlobalError();
      } catch (err) {
        if (isCurrent("contributions", gen, seq)) {
          lastFetchedContribYearRef.current = null;
          markDirty(["contributions"]);
        }
        handleScopedError(err, "contributions", gen, seq);
      }
    },
    [
      client,
      dispatchData,
      effectiveContributionYearRef,
      handleScopedError,
      isCurrent,
      markClean,
      markDirty,
      needsLoad,
      nextSeq,
      onClearGlobalError,
      resolveOptionalAccountsDep,
      sessionGenRef,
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
        optionalAccountsPromise(accDep),
      ]);
      if (!isCurrent("tax", gen, seq)) {
        return;
      }
      dispatchData({
        type: "SET_TAX",
        taxYears: taxYearList,
        pinnedLinks: pinnedLinkList,
        accountsView: resolveOptionalAccountsDep(accDep, accounts, gen),
      });
      markClean("tax");
      onClearGlobalError();
    } catch (err) {
      handleScopedError(err, "tax", gen, seq);
    }
  }, [
    client,
    dispatchData,
    handleScopedError,
    isCurrent,
    markClean,
    nextSeq,
    onClearGlobalError,
    resolveOptionalAccountsDep,
    sessionGenRef,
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
        optionalAccountsPromise(accDep),
      ]);
      if (!isCurrent("loyalty", gen, seq)) {
        return;
      }
      dispatchData({
        type: "SET_LOYALTY",
        loyaltyPrograms: loyaltyProgramList,
        loyaltyActivities: loyaltyActivityList,
        accountsView: resolveOptionalAccountsDep(accDep, accounts, gen),
      });
      markClean("loyalty");
      onClearGlobalError();
    } catch (err) {
      handleScopedError(err, "loyalty", gen, seq);
    }
  }, [
    client,
    dispatchData,
    handleScopedError,
    isCurrent,
    markClean,
    nextSeq,
    onClearGlobalError,
    resolveOptionalAccountsDep,
    sessionGenRef,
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
      dispatchData({
        type: "SET_IDENTITY",
        identityDocuments: identityDocList,
        creditScores: creditScoreList,
        latestCreditScores: latestScoreList,
      });
      markClean("identity");
      onClearGlobalError();
    } catch (err) {
      handleScopedError(err, "identity", gen, seq);
    }
  }, [client, dispatchData, handleScopedError, isCurrent, markClean, nextSeq, onClearGlobalError, sessionGenRef]);

  const refreshBackupExport = useCallback(async () => {
    const gen = sessionGenRef.current;
    const seq = nextSeq("backup-export");
    try {
      const exportableRegs = await client.listExportableRegisters();
      if (!isCurrent("backup-export", gen, seq)) {
        return;
      }
      dispatchData({ type: "SET_BACKUP_EXPORT", exportableRegisters: exportableRegs });
      markClean("backup-export");
      onClearGlobalError();
    } catch (err) {
      handleScopedError(err, "backup-export", gen, seq);
    }
  }, [client, dispatchData, handleScopedError, isCurrent, markClean, nextSeq, onClearGlobalError, sessionGenRef]);

  const refreshScreen = useCallback(
    async (
      targetScreen: ActiveScreen,
      opts?: {
        force?: boolean;
        includeCore?: boolean;
        knownStatus?: BookStatusDto;
        accountsFilterOverride?: RegisterFilterDto;
      },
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
          const targetFilter = opts?.accountsFilterOverride ?? accountsBackendFilterRef.current;
          const curFilterKey = serializeAccountsBackendFilter(targetFilter);
          if (
            needsLoad("accounts", force) ||
            lastFetchedAccountsFilterKeyRef.current !== curFilterKey
          ) {
            tasks.push(refreshAccounts(targetFilter));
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
        case "credit-cards":
          if (
            needsLoad("credit-cards", force) ||
            lastFetchedCardsClosedRef.current !== cardsIncludeClosedRef.current
          ) {
            tasks.push(refreshCreditCards());
          }
          break;
        case "bank-accounts":
          if (
            needsLoad("bank-accounts", force) ||
            lastFetchedCashClosedRef.current !== cashIncludeClosedRef.current
          ) {
            tasks.push(refreshBankAccounts());
          }
          break;
        case "investments":
          if (
            needsLoad("investments", force) ||
            lastFetchedInvestmentsClosedRef.current !== investmentsIncludeClosedRef.current
          ) {
            tasks.push(refreshInvestments());
          }
          break;
        case "retirement":
          if (
            needsLoad("retirement", force) ||
            lastFetchedRetirementClosedRef.current !== retirementIncludeClosedRef.current
          ) {
            tasks.push(refreshRetirement());
          }
          break;
        case "education":
          if (
            needsLoad("education", force) ||
            lastFetchedRetirementClosedRef.current !== educationIncludeClosedRef.current
          ) {
            tasks.push(refreshEducation());
          }
          break;
        case "benefits":
          if (needsLoad("benefits", force)) {
            tasks.push(refreshBenefits());
          }
          break;
        case "assets-property":
          if (
            needsLoad("assets-property", force) ||
            lastFetchedLoansClosedRef.current !== loansIncludeClosedRef.current ||
            lastFetchedPropertiesClosedRef.current !== propertiesIncludeClosedRef.current
          ) {
            tasks.push(refreshAssetsProperty());
          }
          break;
        case "insurance":
          if (needsLoad("insurance", force)) {
            tasks.push(refreshInsurance());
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
      accountsBackendFilterRef,
      cardsIncludeClosedRef,
      cashIncludeClosedRef,
      educationIncludeClosedRef,
      effectiveBudgetYmRef,
      effectiveContributionYearRef,
      investmentsIncludeClosedRef,
      loansIncludeClosedRef,
      needsLoad,
      netWorthFilterRef,
      propertiesIncludeClosedRef,
      refreshAccounts,
      refreshAgenda,
      refreshAssetsProperty,
      refreshBackupExport,
      refreshBankAccounts,
      refreshBenefits,
      refreshBudget,
      refreshContributions,
      refreshCore,
      refreshCreditCards,
      refreshEducation,
      refreshIdentity,
      refreshInsurance,
      refreshInvestments,
      refreshLoyalty,
      refreshNeedsReview,
      refreshNetWorth,
      refreshRegisterMeta,
      refreshRetirement,
      refreshTax,
      retirementIncludeClosedRef,
    ],
  );

  return {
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
  };
}
