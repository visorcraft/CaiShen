import { useCallback, useRef, type Dispatch, type MutableRefObject } from "react";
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

export interface UseScopedRefreshOptions {
  client: CaiShenClient;
  dispatchData: Dispatch<BookDataAction>;
  sessionGenRef: MutableRefObject<number>;
  accountsBackendFilterRef: MutableRefObject<RegisterFilterDto>;
  netWorthFilterRef: MutableRefObject<NetWorthFilterDto>;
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
  lastFetchedBudgetKeyRef: MutableRefObject<string | null>;
  lastFetchedContribYearRef: MutableRefObject<number | null>;
  resetFetchTracking: () => void;
  markDirty: (areas?: readonly DataArea[]) => void;
  markDirtyExcept: (...keepClean: DataArea[]) => void;
  needsLoad: (area: DataArea, force?: boolean) => boolean;
  isAreaLoaded: (area: DataArea) => boolean;
  refreshAccounts: (filterOverride?: RegisterFilterDto) => Promise<void>;
  refreshRegisterMeta: () => Promise<void>;
  refreshAgenda: () => Promise<void>;
  refreshNetWorth: (filterOverride?: NetWorthFilterDto) => Promise<void>;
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
  const dirtyAreasRef = useRef<Set<DataArea>>(new Set());
  const lastFetchedAccountsFilterKeyRef = useRef<string | null>(null);
  const lastFetchedNetWorthKeyRef = useRef<string | null>(null);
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

  const isAreaLoaded = useCallback((area: DataArea): boolean => {
    return loadedAreasRef.current.has(area);
  }, []);

  const markClean = useCallback((...areas: DataArea[]) => {
    for (const area of areas) {
      loadedAreasRef.current.add(area);
      dirtyAreasRef.current.delete(area);
    }
  }, []);

  const handleScopedError = useCallback(
    (err: unknown, key: string, gen: number, seq: number) => {
      if (!isCurrent(key, gen, seq)) {
        return;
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
          onCoreStatusInvalid(status);
          return false;
        }
        onCoreStatusValid(status);
        dispatchData({
          type: "SET_CORE",
          people: peopleList,
          currencies: isCurrent("entity:currencies", gen, currSeq) ? currencyList : undefined,
          subtypes: isCurrent("entity:subtypes", gen, subSeq) ? subtypeList : undefined,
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

  const refreshInvestments = useCallback(async () => {
    const gen = sessionGenRef.current;
    const seq = nextSeq("investments");
    const currSeq = nextSeq("entity:currencies");
    const subSeq = nextSeq("entity:signup-bonuses");
    try {
      const [investments, currencyList, quoteList, signupBonuses] = await Promise.all([
        client.listInvestments(),
        client.listCurrencies(),
        client.listQuotes(),
        client.listSignupBonuses(),
      ]);
      if (!isCurrent("investments", gen, seq)) {
        return;
      }
      dispatchData({
        type: "SET_INVESTMENTS",
        investmentsView: investments,
        currencies: isCurrent("entity:currencies", gen, currSeq) ? currencyList : undefined,
        quotes: quoteList,
        signupBonuses: isCurrent("entity:signup-bonuses", gen, subSeq) ? signupBonuses : undefined,
      });
      markClean("investments");
      onClearGlobalError();
    } catch (err) {
      handleScopedError(err, "investments", gen, seq);
    }
  }, [client, dispatchData, handleScopedError, isCurrent, markClean, nextSeq, onClearGlobalError, sessionGenRef]);

  const refreshRetirement = useCallback(async () => {
    const gen = sessionGenRef.current;
    const seq = nextSeq("retirement");
    const subSeq = nextSeq("entity:subtypes");
    const bonusSeq = nextSeq("entity:signup-bonuses");
    const accDep = startOptionalAccountsDep();
    try {
      const [retirement, subtypeList, benefitsList, educationOverview, signupBonuses, accounts] =
        await Promise.all([
          client.listRetirementAndEducation(),
          client.listAccountSubtypes(),
          client.listBenefitsRecords(),
          client.getEducationOverview(),
          client.listSignupBonuses(),
          accDep ? accDep.promise : Promise.resolve(null),
        ]);
      if (!isCurrent("retirement", gen, seq)) {
        return;
      }
      dispatchData({
        type: "SET_RETIREMENT",
        retirementView: retirement,
        subtypes: isCurrent("entity:subtypes", gen, subSeq) ? subtypeList : undefined,
        benefits: benefitsList,
        educationOverview,
        signupBonuses: isCurrent("entity:signup-bonuses", gen, bonusSeq)
          ? signupBonuses
          : undefined,
        accountsView: resolveOptionalAccountsDep(accDep, accounts, gen),
      });
      markClean("retirement");
      onClearGlobalError();
    } catch (err) {
      handleScopedError(err, "retirement", gen, seq);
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
      dispatchData({
        type: "SET_LOANS_PROPERTY",
        loansView: loans,
        propertiesView: isCurrent("entity:properties", gen, propSeq) ? properties : undefined,
        policies: isCurrent("entity:policies", gen, polSeq) ? policyList : undefined,
      });
      markClean("loans-property");
      onClearGlobalError();
    } catch (err) {
      handleScopedError(err, "loans-property", gen, seq);
    }
  }, [client, dispatchData, handleScopedError, isCurrent, markClean, nextSeq, onClearGlobalError, sessionGenRef]);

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
      dispatchData({
        type: "SET_INSURANCE_VEHICLES",
        vehicles: vehicleList,
        policies: isCurrent("entity:policies", gen, polSeq) ? policyList : undefined,
        propertiesView: isCurrent("entity:properties", gen, propSeq) ? properties : undefined,
        accountsView: resolveOptionalAccountsDep(accDep, accounts, gen),
      });
      markClean("insurance-vehicles");
      onClearGlobalError();
    } catch (err) {
      handleScopedError(err, "insurance-vehicles", gen, seq);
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

  const refreshCardsCash = useCallback(async () => {
    const gen = sessionGenRef.current;
    const seq = nextSeq("cards-cash");
    const bonusSeq = nextSeq("entity:signup-bonuses");
    const accDep = startOptionalAccountsDep();
    try {
      const [cards, cashAccounts, signupBonuses, accounts] = await Promise.all([
        client.listCards(),
        client.listCashAccounts(),
        client.listSignupBonuses(),
        accDep ? accDep.promise : Promise.resolve(null),
      ]);
      if (!isCurrent("cards-cash", gen, seq)) {
        return;
      }
      dispatchData({
        type: "SET_CARDS_CASH",
        cardsView: cards,
        cashView: cashAccounts,
        signupBonuses: isCurrent("entity:signup-bonuses", gen, bonusSeq)
          ? signupBonuses
          : undefined,
        accountsView: resolveOptionalAccountsDep(accDep, accounts, gen),
      });
      markClean("cards-cash");
      onClearGlobalError();
    } catch (err) {
      handleScopedError(err, "cards-cash", gen, seq);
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
        dispatchData({
          type: "SET_BUDGET",
          budgetView: budget,
          accountsView: resolveOptionalAccountsDep(accDep, accounts, gen),
          propertiesView:
            properties && isCurrent("entity:properties", gen, propSeq) ? properties : undefined,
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
          accDep ? accDep.promise : Promise.resolve(null),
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
        accDep ? accDep.promise : Promise.resolve(null),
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
        accDep ? accDep.promise : Promise.resolve(null),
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
      accountsBackendFilterRef,
      effectiveBudgetYmRef,
      effectiveContributionYearRef,
      needsLoad,
      netWorthFilterRef,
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

  return {
    lastFetchedAccountsFilterKeyRef,
    lastFetchedNetWorthKeyRef,
    lastFetchedBudgetKeyRef,
    lastFetchedContribYearRef,
    resetFetchTracking,
    markDirty,
    markDirtyExcept,
    needsLoad,
    isAreaLoaded,
    refreshAccounts,
    refreshRegisterMeta,
    refreshAgenda,
    refreshNetWorth,
    refreshBudget,
    refreshContributions,
    refreshBackupExport,
    refreshScreen,
    runBackgroundNotificationSync,
  };
}
