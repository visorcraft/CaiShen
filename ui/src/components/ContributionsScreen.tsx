import { LedgerWriteButton, LedgerWriteForm } from "./LedgerWriteControls";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type FormEvent,
  type MouseEvent as ReactMouseEvent,
} from "react";
import { useI18n } from "@/i18n/I18nProvider";
import {
  getCachedCollator,
  minorUnitsToEditableString,
  parseBalanceExpressionToMinor,
  parseStrictBigInt,
} from "@/i18n/format";
import type { StaticMessageId } from "@/i18n/keys";
import type { CaiShenClient } from "@/ipc/client";
import type {
  AccountRowDto,
  AccountSubtypeDto,
  ContributionEntryDto,
  ContributionLimitDto,
  ContributionRoomDto,
  ContributionSource,
  ContributionsOverviewDto,
  PersonDto,
  ViewMode,
} from "@/ipc/types";
import { CollapsibleFormCard } from "./CollapsibleFormCard";
import { copyPlainText, useContextMenu, type ContextMenuEntry } from "./ContextMenu";
import { ContributionDeadlinePill } from "./ContributionDeadlinePill";
import {
  ContributionsHeaderKpi,
  computeHouseholdContributionMetrics,
} from "./ContributionsHeaderKpi";
import { DateInputWithToday } from "./DateInputWithToday";
import { useNoPeekInputMask } from "./MaskedValue";
import { YearStepperInput } from "./YearStepperInput";
import { EmptyState } from "./EmptyState";
import { useGlobalPersonFilter, useReportGlobalPersonCounts } from "@/hooks/useGlobalPersonFilter";
import { PersonFilterBar } from "./PersonFilterBar";
import { CollapsibleHeaderSection, HeaderSummaryAmount, ScreenHeader, withScreenChrome } from "./ScreenHeader";
import { localizeKind } from "./StalenessBadge";
import { StatusBanner } from "./StatusBanner";
import { TabBar } from "./TabBar";
import { useToast } from "./ToastProvider";
import {
  computeContributionBucketCounts,
  computeContributionPersonCounts,
  filterContributionEntries,
  filterContributionLimits,
  filterContributionRooms,
  getRoomBucketKey,
  matchesContributionBucket,
  normalizeContributionBucketKey,
  type ContributionBucketCounts,
  type ContributionBucketFilter,
  type ContributionBucketOption,
} from "./contributionsFilters";
import { formatBpsPercent } from "./formHelpers";
import { useConfirmDialog } from "./ConfirmDialog";
import { MaskedPercentValue, MaskedValue } from "./MaskedValue";

export {
  computeContributionBucketCounts,
  computeContributionPersonCounts,
  filterContributionEntries,
  filterContributionLimits,
  filterContributionRooms,
  getRoomBucketKey,
  matchesContributionBucket,
  normalizeContributionBucketKey,
  type ContributionBucketCounts,
  type ContributionBucketFilter,
  type ContributionBucketOption,
};
import {
  MaskedMoneyValue,
  SortableHeader,
  SpreadsheetScrollFrame,
  SpreadsheetToolbar,
  ViewModeToggle,
  compareMinorUnits,
  compareNullableNumbers,
  compareStrings,
  sumMinorUnits,
  useSheetSort,
} from "./spreadsheet";
import { leadingSpan, useTableColumns, type TableColumnDef } from "./TableColumns";
import { useScreenActions } from "./useScreenActions";

const MIN_CONTRIB_TAX_YEAR = 2000;
const MAX_CONTRIB_TAX_YEAR = 2100;

const CONTRIBUTION_SOURCES: readonly {
  readonly code: ContributionSource;
  readonly labelKey: StaticMessageId;
}[] = [
  { code: "employee", labelKey: "ctr-source-employee" },
  { code: "employer", labelKey: "ctr-source-employer" },
  { code: "rollover", labelKey: "ctr-source-rollover" },
];

type RoomSortCol = "person" | "subtype" | "kind" | "used" | "limit" | "remaining" | "pct" | "employer" | "rollover";
type LimitSortCol = "person" | "subtype" | "kind" | "limit" | "note";
type EntrySortCol = "date" | "account" | "person" | "subtype" | "source" | "amount" | "notes";

/** Exportable column ids in `buildRoomsTsv` order. */
const ROOMS_TSV_COLUMN_IDS = [
  "person",
  "subtype",
  "kind",
  "used",
  "limit",
  "remaining",
  "pct",
  "employer",
  "rollover",
  "status",
] as const;

/** Exportable column ids in `buildLimitsTsv` order. */
const LIMITS_TSV_COLUMN_IDS = ["person", "subtype", "kind", "limit", "note"] as const;

/** Exportable column ids in `buildEntriesTsv` order. */
const ENTRIES_TSV_COLUMN_IDS = [
  "date",
  "account",
  "person",
  "subtype",
  "source",
  "amount",
  "notes",
] as const;

export interface ContributionsScreenProps {
  ignoredPersonIds?: readonly number[];
  onChangeIgnoredPersonIds?: (next: number[]) => void;
  client: CaiShenClient;
  overview: ContributionsOverviewDto;
  taxYear: number;
  onChangeTaxYear: (year: number) => void;
  people: PersonDto[];
  accounts: AccountRowDto[];
  subtypes: AccountSubtypeDto[];
  viewMode?: ViewMode;
  onChangeViewMode?: (next: ViewMode) => void;
  maskAmounts?: boolean;
  confirmBeforeDelete?: boolean;
  today: string;
  lockEpoch?: number;
  reportingCurrency: string;
  reportingScale: number;
  onDataUpdated: () => Promise<void>;
  onLockedError: () => void;
}

interface PersonContributionSummary {
  personId: number;
  personName: string;
  color: string;
  rooms: ContributionRoomDto[];
  totalYtdMinor: string;
  totalLimitMinor: string | null;
  totalRemainingMinor: string | null;
  overallPercentBps: number | null;
  anyOverLimit: boolean;
  atLimit: boolean;
}

function clampProgressPercent(bps: number | null | undefined): number {
  if (bps == null || !Number.isFinite(bps) || bps <= 0) {
    return 0;
  }
  return Math.min(100, Math.round(bps / 100));
}

function prefersReducedMotion(): boolean {
  if (typeof document !== "undefined" && document.documentElement.dataset.motion === "reduced") {
    return true;
  }
  if (typeof window !== "undefined" && typeof window.matchMedia === "function") {
    return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  }
  return false;
}

function resolveBestAccountForRoom(
  eligibleAccounts: readonly AccountRowDto[],
  personId: number,
  room?: ContributionRoomDto,
): number {
  if (eligibleAccounts.length === 0) return 0;
  const eligibleById = new Map(eligibleAccounts.map((a) => [a.id, a]));
  if (room) {
    for (const acc of room.accounts) {
      if (eligibleById.has(acc.account_id)) {
        return acc.account_id;
      }
    }
    const exactMatch = eligibleAccounts.find(
      (a) =>
        a.owner_ids.includes(room.person_id) &&
        a.subtype === room.subtype_code &&
        a.kind === room.account_kind,
    );
    if (exactMatch) return exactMatch.id;

    const subtypeMatch = eligibleAccounts.find(
      (a) => a.owner_ids.includes(room.person_id) && a.subtype === room.subtype_code,
    );
    if (subtypeMatch) return subtypeMatch.id;

    const kindMatch = eligibleAccounts.find(
      (a) => a.owner_ids.includes(room.person_id) && a.kind === room.account_kind,
    );
    if (kindMatch) return kindMatch.id;
  }
  return (
    eligibleAccounts.find((a) => a.owner_ids.includes(personId))?.id ??
    eligibleAccounts[0]?.id ??
    0
  );
}

export const ContributionsScreen = withScreenChrome(function ContributionsScreen({
  client,
  overview: fullOverview,
  ignoredPersonIds,
  onChangeIgnoredPersonIds,
  taxYear,
  onChangeTaxYear,
  people,
  accounts,
  subtypes,
  viewMode = "boxes",
  onChangeViewMode,
  maskAmounts = false,
  confirmBeforeDelete = true,
  today,
  lockEpoch = 0,
  reportingCurrency,
  reportingScale,
  onDataUpdated,
  onLockedError,
}: ContributionsScreenProps) {
  const { locale, t, formatInt, formatMoney, formatDate, formatError } = useI18n();
  const { confirm } = useConfirmDialog();
  const { openContextMenu, openMenuAtElement } = useContextMenu();
  const [localIgnoredPersonIds, setLocalIgnoredPersonIds] = useState<number[]>([]);
  const [showIgnoredPeople, setShowIgnoredPeople] = useState(false);
  const ignored = useMemo(
    () => new Set(ignoredPersonIds ?? localIgnoredPersonIds),
    [ignoredPersonIds, localIgnoredPersonIds],
  );
  const ignoredPeople = people.filter((person) => ignored.has(person.id));
  const changeIgnored = onChangeIgnoredPersonIds ?? setLocalIgnoredPersonIds;
  const overview = useMemo(() => {
    if (ignored.size === 0) return fullOverview;
    const ownerByAccount = new Map(accounts.map((account) => [account.id, account.owner_ids[0]]));
    return {
      ...fullOverview,
      rooms: fullOverview.rooms.filter((room) => !ignored.has(room.person_id)),
      limits: fullOverview.limits.filter((limit) => !ignored.has(limit.person_id)),
      entries: fullOverview.entries.filter((entry) => {
        const owner = entry.primary_owner_id ?? ownerByAccount.get(entry.account_id);
        return owner == null || !ignored.has(owner);
      }),
    };
  }, [accounts, fullOverview, ignored]);
  const { pushToast } = useToast();
  const entryFormRef = useRef<HTMLFormElement | null>(null);
  const entryAmountInputRef = useRef<HTMLInputElement | null>(null);
  const collator = useMemo(() => getCachedCollator(locale), [locale]);
  const dash = t("balance-unknown-dash");
  const roomsColumns = useMemo<readonly TableColumnDef[]>(
    () => [
      { id: "person", label: t("sheet-col-person"), locked: true },
      { id: "subtype", label: t("sheet-col-subtype") },
      { id: "kind", label: t("sheet-col-type") },
      { id: "used", label: t("ctr-room-employee-used") },
      { id: "limit", label: t("ctr-room-limit") },
      { id: "remaining", label: t("ctr-room-remaining") },
      { id: "pct", label: t("sheet-col-used-pct") },
      { id: "employer", label: t("ctr-room-employer-total") },
      { id: "rollover", label: t("ctr-room-rollover-total") },
      { id: "status", label: t("sheet-col-status") },
      { id: "actions", label: t("sheet-col-actions"), locked: true },
    ],
    [t],
  );
  const roomsCols = useTableColumns("contributions-rooms", roomsColumns, lockEpoch);
  const limitsColumns = useMemo<readonly TableColumnDef[]>(
    () => [
      { id: "person", label: t("sheet-col-person"), locked: true },
      { id: "subtype", label: t("sheet-col-subtype") },
      { id: "kind", label: t("sheet-col-type") },
      { id: "limit", label: t("ctr-limit-amount") },
      { id: "note", label: t("sheet-col-notes") },
      { id: "actions", label: t("sheet-col-actions"), locked: true },
    ],
    [t],
  );
  const limitsCols = useTableColumns("contributions-limits", limitsColumns, lockEpoch);
  const entriesColumns = useMemo<readonly TableColumnDef[]>(
    () => [
      { id: "date", label: t("sheet-col-date"), locked: true },
      { id: "account", label: t("sheet-col-account") },
      { id: "person", label: t("sheet-col-person") },
      { id: "subtype", label: t("sheet-col-subtype") },
      { id: "source", label: t("ctr-entry-source") },
      { id: "amount", label: t("sheet-col-amount") },
      { id: "notes", label: t("sheet-col-notes") },
      { id: "actions", label: t("sheet-col-actions"), locked: true },
    ],
    [t],
  );
  const entriesCols = useTableColumns("contributions-entries", entriesColumns, lockEpoch);
  const [filterState, setFilterState] = useState<{
    epoch: number;
    personId: number | null;
    bucketFilter: ContributionBucketFilter;
  }>(() => ({
    epoch: lockEpoch,
    personId: null,
    bucketFilter: "all",
  }));
  const globalPersonFilter = useGlobalPersonFilter();
  const setGlobalPersonId = globalPersonFilter?.setSelectedPersonId;
  const selectedPersonId = globalPersonFilter
    ? globalPersonFilter.selectedPersonId
    : filterState.epoch === lockEpoch ? filterState.personId : null;
  if (!globalPersonFilter && selectedPersonId !== null && ignored.has(selectedPersonId)) {
    setFilterState({ ...filterState, personId: null });
  }
  const bucketFilter: ContributionBucketFilter =
    filterState.epoch === lockEpoch ? filterState.bucketFilter : "all";
  const hasActiveFilters = selectedPersonId !== null || bucketFilter !== "all";
  const handleSelectPerson = useCallback(
    (nextPersonId: number | null) => {
      if (setGlobalPersonId) {
        setGlobalPersonId(nextPersonId);
        return;
      }
      setFilterState((prev) => ({
        epoch: lockEpoch,
        personId: nextPersonId,
        bucketFilter: prev.epoch === lockEpoch ? prev.bucketFilter : "all",
      }));
    },
    [lockEpoch, setGlobalPersonId],
  );
  const handleSelectBucket = useCallback(
    (nextBucket: ContributionBucketFilter) => {
      setFilterState((prev) => ({
        epoch: lockEpoch,
        personId: prev.epoch === lockEpoch ? prev.personId : null,
        bucketFilter: nextBucket,
      }));
    },
    [lockEpoch],
  );
  const handleClearFilters = useCallback(() => {
    setGlobalPersonId?.(null);
    setFilterState({ epoch: lockEpoch, personId: null, bucketFilter: "all" });
  }, [lockEpoch, setGlobalPersonId]);
  const [roomsQuery, setRoomsQuery] = useState("");
  const [limitsQuery, setLimitsQuery] = useState("");
  const [entriesQuery, setEntriesQuery] = useState("");
  const roomsSort = useSheetSort<RoomSortCol>("person");
  const limitsSort = useSheetSort<LimitSortCol>("person");
  const entriesSort = useSheetSort<EntrySortCol>("date", "desc");

  // Strictly match core validation:
  // - Upsert Limit person dropdown: non-entity people only
  // - Contribution Entry account dropdown: retirement & education accounts only
  const eligiblePeople = useMemo(
    () => people.filter((p) => !p.archived && p.kind !== "entity"),
    [people],
  );
  const eligibleAccounts = useMemo(
    () =>
      accounts.filter(
        (a) => !a.closed_on && (a.kind === "retirement" || a.kind === "education"),
      ),
    [accounts],
  );

  const [tab, setTab] = useState<"rooms" | "limits" | "entries">("rooms");
  const [banner, setBanner] = useState<{ kind: "success" | "warning" | "error"; text: string } | null>(
    null,
  );
  const [seedBusy, setSeedBusy] = useState(false);

  // Limit upsert form state
  const [limitFormExpanded, setLimitFormExpanded] = useState<boolean>(
    () => fullOverview.limits.length === 0,
  );
  const [editingLimitMode, setEditingLimitMode] = useState(false);
  const [limitPersonId, setLimitPersonId] = useState<number>(eligiblePeople[0]?.id ?? 0);
  const [limitSubtypeId, setLimitSubtypeId] = useState<number>(subtypes[0]?.id ?? 0);
  const [limitAmount, setLimitAmount] = useState("");
  const [limitNote, setLimitNote] = useState("");
  const [limitBusy, setLimitBusy] = useState(false);

  // Contribution entry form state
  const [entryFormExpanded, setEntryFormExpanded] = useState<boolean>(
    () => fullOverview.entries.length === 0,
  );
  const [editingEntryId, setEditingEntryId] = useState<number | null>(null);
  const [editingEntryVersion, setEditingEntryVersion] = useState(1);
  const [entryAccountId, setEntryAccountId] = useState<number>(eligibleAccounts[0]?.id ?? 0);
  const [entryDate, setEntryDate] = useState(today || `${taxYear}-01-01`);
  const [entryTaxYear, setEntryTaxYear] = useState(String(taxYear));
  const [entryAmount, setEntryAmount] = useState("");
  const [entrySource, setEntrySource] = useState<string>("employee");
  const [entryNotes, setEntryNotes] = useState("");
  const [entryBusy, setEntryBusy] = useState(false);
  const [quickLogRoomKey, setQuickLogRoomKey] = useState<string | null>(null);
  const [quickLogFocusSeq, setQuickLogFocusSeq] = useState(0);
  const prevLockEpochRef = useRef(lockEpoch);
  const lockEpochRef = useRef(lockEpoch);
  lockEpochRef.current = lockEpoch;
  const maskAmountsRef = useRef(maskAmounts);
  maskAmountsRef.current = maskAmounts;
  const noPeekInput = useNoPeekInputMask(maskAmounts, lockEpoch);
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
    if (prevLockEpochRef.current === lockEpoch) {
      return;
    }
    prevLockEpochRef.current = lockEpoch;
    setFilterState({ epoch: lockEpoch, personId: null, bucketFilter: "all" });
    setRoomsQuery("");
    setLimitsQuery("");
    setEntriesQuery("");
    setBanner(null);
    setLimitFormExpanded(false);
    setEditingLimitMode(false);
    setLimitAmount("");
    setLimitNote("");
    setEntryFormExpanded(false);
    setEditingEntryId(null);
    setEditingEntryVersion(1);
    setEntryAmount("");
    setEntryNotes("");
    setQuickLogRoomKey(null);
  }, [lockEpoch]);

  useEffect(() => {
    if (tab !== "entries" || quickLogFocusSeq === 0) return;
    const formEl = entryFormRef.current;
    if (formEl && typeof formEl.scrollIntoView === "function") {
      formEl.scrollIntoView({
        behavior: prefersReducedMotion() ? "auto" : "smooth",
        block: "nearest",
      });
    }
    entryAmountInputRef.current?.focus();
  }, [tab, quickLogFocusSeq]);

  useEffect(() => {
    if (eligiblePeople.length > 0 && !eligiblePeople.some((p) => p.id === limitPersonId)) {
      setLimitPersonId(eligiblePeople[0]!.id);
    }
  }, [eligiblePeople, limitPersonId]);

  useEffect(() => {
    if (subtypes.length > 0 && !subtypes.some((s) => s.id === limitSubtypeId)) {
      setLimitSubtypeId(subtypes[0]!.id);
    }
  }, [subtypes, limitSubtypeId]);

  useEffect(() => {
    if (eligibleAccounts.length > 0 && !eligibleAccounts.some((a) => a.id === entryAccountId)) {
      setEntryAccountId(eligibleAccounts[0]!.id);
    }
  }, [eligibleAccounts, entryAccountId]);

  useEffect(() => {
    if (editingEntryId === null) {
      setEntryTaxYear(String(taxYear));
    }
  }, [taxYear, editingEntryId]);

  const { handleError } = useScreenActions({
    client,
    onLockedError,
    onBanner: setBanner,
    onConflict: onDataUpdated,
  });

  const localizeSource = useCallback(
    (source: string): string => {
      const found = CONTRIBUTION_SOURCES.find((s) => s.code === source);
      return found ? t(found.labelKey) : source;
    },
    [t],
  );

  const handleSeedStarterLimits = async () => {
    setSeedBusy(true);
    setBanner(null);
    try {
      const res = await client.seedStarterContributionLimits(taxYear);
      await onDataUpdated();
      setBanner({
        kind: "success",
        text:
          res.inserted_count > 0
            ? t("ctr-seed-done", { count: res.inserted_count, year: res.tax_year })
            : t("ctr-seed-none", { year: res.tax_year }),
      });
    } catch (err) {
      handleError(err);
    } finally {
      setSeedBusy(false);
    }
  };

  const handleDismissStarterNotice = async () => {
    setSeedBusy(true);
    setBanner(null);
    try {
      await client.acknowledgeContributionStarterNotice(taxYear);
      await onDataUpdated();
    } catch (err) {
      handleError(err);
    } finally {
      setSeedBusy(false);
    }
  };

  const handleSaveLimit = async (e: FormEvent) => {
    e.preventDefault();
    if (!limitPersonId || !limitSubtypeId) return;
    const parsed = parseBalanceExpressionToMinor(limitAmount, reportingScale, locale);
    if (!parsed.ok) {
      setBanner({ kind: "error", text: formatError("invalid_money") });
      return;
    }
    setLimitBusy(true);
    setBanner(null);
    try {
      const amountMinor = parsed.minor.toString();
      const saved = await client.upsertContributionLimit({
        person_id: limitPersonId,
        subtype_id: limitSubtypeId,
        tax_year: taxYear,
        limit_amount_minor: amountMinor,
        note: limitNote.trim() || null,
      });
      setLimitAmount("");
      setLimitNote("");
      setEditingLimitMode(false);
      await onDataUpdated();
      setBanner({
        kind: "success",
        text: t("ctr-limit-saved", {
          year: saved.tax_year,
          person: saved.person_name,
          subtype: saved.subtype_label,
        }),
      });
    } catch (err) {
      handleError(err);
    } finally {
      setLimitBusy(false);
    }
  };

  const startEditLimit = (lim: ContributionLimitDto) => {
    setLimitFormExpanded(true);
    setEditingLimitMode(true);
    setLimitPersonId(lim.person_id);
    setLimitSubtypeId(lim.subtype_id);
    setLimitAmount(minorUnitsToEditableString(lim.limit_amount_minor, reportingScale));
    setLimitNote(lim.note ?? "");
  };

  const handleDeleteLimit = async (id: number) => {
    if (deleteBusyRef.current) return;
    const startEpoch = lockEpochRef.current;
    deleteBusyRef.current = true;
    let startedMutation = false;
    try {
      const target = overview.limits.find((l) => l.id === id);
      if (
        !(await confirm({
          message: target
            ? t("confirm-delete-named-prompt", {
                name: `${target.person_name} - ${target.subtype_label}`,
              })
            : t("confirm-delete-prompt"),
          confirmBeforeDelete,
        }))
      ) {
        return;
      }
      if (!mountedRef.current || lockEpochRef.current !== startEpoch) return;
      startedMutation = true;
      setLimitBusy(true);
      setBanner(null);
      await client.deleteContributionLimit(id);
      if (!mountedRef.current || lockEpochRef.current !== startEpoch) return;
      await onDataUpdated();
      if (!mountedRef.current || lockEpochRef.current !== startEpoch) return;
      pushToast({ kind: "success", text: t("ctr-limit-deleted") });
    } catch (err) {
      if (mountedRef.current && lockEpochRef.current === startEpoch) handleError(err);
    } finally {
      if (lockEpochRef.current === startEpoch) {
        deleteBusyRef.current = false;
        if (startedMutation && mountedRef.current) setLimitBusy(false);
      }
    }
  };

  const resetEntryForm = () => {
    setEditingEntryId(null);
    setEditingEntryVersion(1);
    setEntryAccountId(eligibleAccounts[0]?.id ?? 0);
    setEntryDate(today || `${taxYear}-01-01`);
    setEntryTaxYear(String(taxYear));
    setEntryAmount("");
    setEntrySource("employee");
    setEntryNotes("");
    setQuickLogRoomKey(null);
  };

  const startEditEntry = (entry: ContributionEntryDto) => {
    setEntryFormExpanded(true);
    setEditingEntryId(entry.id);
    setEditingEntryVersion(entry.version);
    setEntryAccountId(entry.account_id);
    setEntryDate(entry.contributed_on);
    setEntryTaxYear(String(entry.tax_year));
    setEntryAmount(minorUnitsToEditableString(entry.amount_minor, reportingScale));
    setEntrySource(entry.source);
    setEntryNotes(entry.notes ?? "");
    setQuickLogRoomKey(null);
  };

  const handleSubmitEntry = async (e: FormEvent) => {
    e.preventDefault();
    if (!entryAccountId || !entryDate.trim()) return;
    const parsedMoney = parseBalanceExpressionToMinor(entryAmount, reportingScale, locale);
    if (!parsedMoney.ok) {
      setBanner({ kind: "error", text: formatError("invalid_money") });
      return;
    }
    const parsedYear = Number(entryTaxYear.trim());
    if (!Number.isInteger(parsedYear) || parsedYear < 1970 || parsedYear > 2200) {
      setBanner({ kind: "error", text: formatError("invalid_constraint") });
      return;
    }
    setEntryBusy(true);
    setBanner(null);
    try {
      const amountMinor = parsedMoney.minor.toString();
      if (editingEntryId !== null) {
        const updated = await client.updateContributionEntry({
          id: editingEntryId,
          expected_version: editingEntryVersion,
          account_id: entryAccountId,
          contributed_on: entryDate.trim(),
          tax_year: parsedYear,
          amount_minor: amountMinor,
          source: entrySource,
          notes: entryNotes.trim() || null,
        });
        resetEntryForm();
        await onDataUpdated();
        setBanner({
          kind: !maskAmountsRef.current && updated.over_limit ? "warning" : "success",
          text: t("ctr-entry-updated", { name: updated.account_name }),
        });
      } else {
        const created = await client.addContributionEntry({
          account_id: entryAccountId,
          contributed_on: entryDate.trim(),
          tax_year: parsedYear,
          amount_minor: amountMinor,
          source: entrySource,
          notes: entryNotes.trim() || null,
        });
        resetEntryForm();
        await onDataUpdated();
        setBanner({
          kind: !maskAmountsRef.current && created.over_limit ? "warning" : "success",
          text: t("ctr-entry-created", { name: created.account_name }),
        });
        pushToast({
          kind: !maskAmountsRef.current && created.over_limit ? "warning" : "success",
          text: t("contrib-logged-toast", { account: created.account_name }),
        });
      }
    } catch (err) {
      handleError(err);
    } finally {
      setEntryBusy(false);
    }
  };

  const handleDeleteEntry = async (id: number) => {
    if (deleteBusyRef.current) return;
    const startEpoch = lockEpochRef.current;
    deleteBusyRef.current = true;
    let startedMutation = false;
    try {
      const target = overview.entries.find((e) => e.id === id);
      if (
        !(await confirm({
          message: target
            ? t("confirm-delete-named-prompt", {
                name: `${target.account_name} (${formatDate(target.contributed_on)})`,
              })
            : t("confirm-delete-prompt"),
          confirmBeforeDelete,
        }))
      ) {
        return;
      }
      if (!mountedRef.current || lockEpochRef.current !== startEpoch) return;
      startedMutation = true;
      setEntryBusy(true);
      setBanner(null);
      await client.deleteContributionEntry(id);
      if (!mountedRef.current || lockEpochRef.current !== startEpoch) return;
      if (editingEntryId === id) resetEntryForm();
      await onDataUpdated();
      if (!mountedRef.current || lockEpochRef.current !== startEpoch) return;
      pushToast({ kind: "success", text: t("ctr-entry-deleted") });
    } catch (err) {
      if (mountedRef.current && lockEpochRef.current === startEpoch) handleError(err);
    } finally {
      if (lockEpochRef.current === startEpoch) {
        deleteBusyRef.current = false;
        if (startedMutation && mountedRef.current) setEntryBusy(false);
      }
    }
  };

  const personCounts = useMemo(
    () => computeContributionPersonCounts(overview.rooms),
    [overview.rooms],
  );

  const filterPeople = useMemo(
    () =>
      people.filter(
        (p) => !ignored.has(p.id) && ((!p.archived && p.kind !== "entity") || personCounts.has(p.id)),
      ),
    [ignored, people, personCounts],
  );

  const personFilteredRooms = useMemo(
    () => filterContributionRooms(overview.rooms, selectedPersonId, "all"),
    [overview.rooms, selectedPersonId],
  );

  const bucketCounts = useMemo(
    () => computeContributionBucketCounts(personFilteredRooms, overview.rooms),
    [overview.rooms, personFilteredRooms],
  );

  const filteredRooms = useMemo(
    () => filterContributionRooms(overview.rooms, selectedPersonId, bucketFilter),
    [bucketFilter, overview.rooms, selectedPersonId],
  );

  const filteredLimits = useMemo(
    () => filterContributionLimits(overview.limits, selectedPersonId, bucketFilter),
    [bucketFilter, overview.limits, selectedPersonId],
  );

  const filteredEntries = useMemo(
    () =>
      filterContributionEntries(overview.entries, fullOverview.rooms, selectedPersonId, bucketFilter),
    [bucketFilter, overview.entries, fullOverview.rooms, selectedPersonId],
  );

  const personDashboards = useMemo<PersonContributionSummary[]>(() => {
    const peopleById = new Map(people.map((p) => [p.id, p]));
    const grouped = new Map<number, ContributionRoomDto[]>();
    for (const room of filteredRooms) {
      const list = grouped.get(room.person_id);
      if (list) {
        list.push(room);
      } else {
        grouped.set(room.person_id, [room]);
      }
    }

    const result: PersonContributionSummary[] = [];
    for (const [personId, rooms] of grouped.entries()) {
      const person = peopleById.get(personId);
      let totalYtd = 0n;
      let limitedYtd = 0n;
      let totalLimit = 0n;
      let totalRemaining = 0n;
      let hasAnyLimit = false;
      const anyOverLimit = rooms.some((r) => r.over_limit);

      for (const room of rooms) {
        const used = parseStrictBigInt(room.employee_used_minor) ?? 0n;
        totalYtd += used;
        if (room.limit_amount_minor != null) {
          const lim = parseStrictBigInt(room.limit_amount_minor);
          if (lim !== null) {
            totalLimit += lim;
            limitedYtd += used;
            hasAnyLimit = true;
            const rem =
              room.remaining_room_minor != null
                ? (parseStrictBigInt(room.remaining_room_minor) ?? 0n)
                : lim - used;
            if (rem > 0n) {
              totalRemaining += rem;
            }
          }
        }
      }

      const overallPercentBps =
        hasAnyLimit && totalLimit > 0n
          ? Number((limitedYtd * 10000n) / totalLimit)
          : null;
      const atLimit =
        !anyOverLimit && hasAnyLimit && totalLimit > 0n && totalRemaining === 0n;

      result.push({
        personId,
        personName: person?.preferred_name ?? rooms[0]?.person_name ?? "",
        color: person?.color || "var(--accent)",
        rooms,
        totalYtdMinor: totalYtd.toString(),
        totalLimitMinor: hasAnyLimit ? totalLimit.toString() : null,
        totalRemainingMinor: hasAnyLimit ? totalRemaining.toString() : null,
        overallPercentBps,
        anyOverLimit,
        atLimit,
      });
    }
    return result;
  }, [filteredRooms, people]);

  const activeEntryRoom = useMemo<ContributionRoomDto | null>(() => {
    if (quickLogRoomKey) {
      const matched = fullOverview.rooms.find(
        (r) => `${r.person_id}-${r.subtype_id}` === quickLogRoomKey,
      );
      if (matched) return matched;
    }
    if (!entryAccountId) return null;
    const byLinkedAccount = fullOverview.rooms.find((r) =>
      r.accounts.some((acc) => acc.account_id === entryAccountId),
    );
    if (byLinkedAccount) return byLinkedAccount;
    const acct = eligibleAccounts.find((a) => a.id === entryAccountId);
    if (!acct) return null;
    return (
      fullOverview.rooms.find(
        (r) =>
          acct.owner_ids.includes(r.person_id) &&
          r.subtype_code === acct.subtype &&
          r.account_kind === acct.kind,
      ) ?? null
    );
  }, [eligibleAccounts, entryAccountId, fullOverview.rooms, quickLogRoomKey]);

  const activeEntryRemainingMinor = useMemo<bigint | null>(() => {
    if (!activeEntryRoom || activeEntryRoom.remaining_room_minor == null) {
      return null;
    }
    const parsed = parseStrictBigInt(activeEntryRoom.remaining_room_minor);
    return parsed !== null && parsed > 0n ? parsed : null;
  }, [activeEntryRoom]);

  const handleQuickLogContribution = (personId: number, room?: ContributionRoomDto) => {
    resetEntryForm();
    const preferredAccountId = resolveBestAccountForRoom(eligibleAccounts, personId, room);
    if (preferredAccountId) {
      setEntryAccountId(preferredAccountId);
    }
    setQuickLogRoomKey(room ? `${room.person_id}-${room.subtype_id}` : null);
    setEntryFormExpanded(true);
    setTab("entries");
    setQuickLogFocusSeq((n) => n + 1);
  };

  const handleQuickEditLimit = (room: ContributionRoomDto) => {
    setLimitPersonId(room.person_id);
    setLimitSubtypeId(room.subtype_id);
    setLimitAmount(minorUnitsToEditableString(room.limit_amount_minor, reportingScale));
    setLimitNote(room.limit_note ?? "");
    setEditingLimitMode(true);
    setLimitFormExpanded(true);
    setTab("limits");
  };

  const buildIgnorePersonAction = (personId: number, name: string) => ({
    id: "ignore-person",
    label: t("contrib-ignore-person", { name }),
    onSelect: () => {
      if (selectedPersonId === personId) handleSelectPerson(null);
      changeIgnored([...ignored, personId]);
    },
  });

  const buildRoomMenuEntries = (room: ContributionRoomDto): ContextMenuEntry[] => [
    {
      id: "edit-limit",
      requiresWrite: true,
      label: t("ctr-room-edit-limit"),
      onSelect: () => handleQuickEditLimit(room),
    },
    {
      id: "log-contribution",
      requiresWrite: true,
      label: t("ctr-dash-log-contribution"),
      disabled: eligibleAccounts.length === 0,
      onSelect: () => handleQuickLogContribution(room.person_id, room),
    },
    { id: "div-copy", kind: "divider" },
    {
      id: "copy",
      label: t("ctx-copy"),
      onSelect: () => {
        void copyPlainText(
          maskAmounts
            ? `${room.person_name} - ${room.subtype_label}`
            : `${room.person_name} - ${room.subtype_label}: ${formatMoney(room.employee_used_minor, reportingCurrency, reportingScale)}`,
        );
      },
    },
    buildIgnorePersonAction(room.person_id, room.person_name),
  ];

  const openRoomContextMenu = (e: ReactMouseEvent, room: ContributionRoomDto) => {
    openContextMenu(e, buildRoomMenuEntries(room));
  };

  const buildLimitMenuEntries = (lim: ContributionLimitDto): ContextMenuEntry[] => [
    {
      id: "edit",
      requiresWrite: true,
      label: t("ctx-edit"),
      onSelect: () => startEditLimit(lim),
    },
    {
      id: "copy",
      label: t("ctx-copy"),
      onSelect: () => {
        void copyPlainText(
          maskAmounts
            ? `${lim.person_name} - ${lim.subtype_label}`
            : `${lim.person_name} - ${lim.subtype_label}: ${formatMoney(lim.limit_amount_minor, reportingCurrency, reportingScale)}`,
        );
      },
    },
    { id: "div-del", kind: "divider" },
    {
      id: "delete",
      requiresWrite: true,
      label: t("ctx-delete"),
      danger: true,
      disabled: limitBusy,
      onSelect: () => handleDeleteLimit(lim.id),
    },
    buildIgnorePersonAction(lim.person_id, lim.person_name),
  ];

  const openLimitContextMenu = (e: ReactMouseEvent, lim: ContributionLimitDto) => {
    openContextMenu(e, buildLimitMenuEntries(lim));
  };

  const buildEntryMenuEntries = (entry: ContributionEntryDto): ContextMenuEntry[] => {
    const ownerId = entry.primary_owner_id ?? accounts.find((account) => account.id === entry.account_id)?.owner_ids[0];
    const person = people.find((candidate) => candidate.id === ownerId);
    return [
      {
        id: "edit",
        requiresWrite: true,
        label: t("ctx-edit"),
        onSelect: () => startEditEntry(entry),
      },
      {
        id: "copy",
        label: t("ctx-copy"),
        onSelect: () => {
          void copyPlainText(
            maskAmounts
              ? `${entry.account_name} (${formatDate(entry.contributed_on)})`
              : `${entry.account_name} (${formatDate(entry.contributed_on)}): ${formatMoney(entry.amount_minor, reportingCurrency, reportingScale)}`,
          );
        },
      },
      { id: "div-del", kind: "divider" },
      {
        id: "delete",
        requiresWrite: true,
        label: t("ctx-delete"),
        danger: true,
        disabled: entryBusy,
        onSelect: () => handleDeleteEntry(entry.id),
      },
      ...(person ? [buildIgnorePersonAction(person.id, person.preferred_name)] : []),
    ];
  };

  const openEntryContextMenu = (e: ReactMouseEvent, entry: ContributionEntryDto) => {
    openContextMenu(e, buildEntryMenuEntries(entry));
  };

  const peopleById = useMemo(() => new Map(people.map((p) => [p.id, p])), [people]);
  const accountsById = useMemo(() => new Map(accounts.map((a) => [a.id, a])), [accounts]);

  const sheetRooms = useMemo(() => {
    const q = roomsQuery.trim().toLowerCase();
    const filtered = filteredRooms.filter((r) => {
      if (!q) return true;
      return [r.person_name, r.subtype_label, r.account_kind, r.limit_note ?? ""]
        .join(" ")
        .toLowerCase()
        .includes(q);
    });
    const dir = roomsSort.sortDir === "asc" ? 1 : -1;
    filtered.sort((a, b) => {
      let cmp = 0;
      switch (roomsSort.sortCol) {
        case "person":
          cmp = compareStrings(a.person_name, b.person_name, collator);
          break;
        case "subtype":
          cmp = compareStrings(a.subtype_label, b.subtype_label, collator);
          break;
        case "kind":
          cmp = compareStrings(localizeKind(a.account_kind, t), localizeKind(b.account_kind, t), collator);
          break;
        case "used":
          cmp = compareMinorUnits(a.employee_used_minor, b.employee_used_minor);
          break;
        case "limit":
          cmp = compareMinorUnits(a.limit_amount_minor, b.limit_amount_minor);
          break;
        case "remaining":
          cmp = compareMinorUnits(a.remaining_room_minor, b.remaining_room_minor);
          break;
        case "pct":
          cmp = compareNullableNumbers(a.percent_used_bps, b.percent_used_bps);
          break;
        case "employer":
          cmp = compareMinorUnits(a.employer_total_minor, b.employer_total_minor);
          break;
        case "rollover":
          cmp = compareMinorUnits(a.rollover_total_minor, b.rollover_total_minor);
          break;
      }
      if (cmp === 0) {
        cmp = compareStrings(a.subtype_label, b.subtype_label, collator);
      }
      return cmp * dir;
    });
    return filtered;
  }, [collator, filteredRooms, roomsQuery, roomsSort.sortCol, roomsSort.sortDir, t]);

  const sheetLimits = useMemo(() => {
    const q = limitsQuery.trim().toLowerCase();
    const filtered = filteredLimits.filter((lim) => {
      if (!q) return true;
      return [lim.person_name, lim.subtype_label, lim.account_kind, lim.note ?? ""]
        .join(" ")
        .toLowerCase()
        .includes(q);
    });
    const dir = limitsSort.sortDir === "asc" ? 1 : -1;
    filtered.sort((a, b) => {
      let cmp = 0;
      switch (limitsSort.sortCol) {
        case "person":
          cmp = compareStrings(a.person_name, b.person_name, collator);
          break;
        case "subtype":
          cmp = compareStrings(a.subtype_label, b.subtype_label, collator);
          break;
        case "kind":
          cmp = compareStrings(localizeKind(a.account_kind, t), localizeKind(b.account_kind, t), collator);
          break;
        case "limit":
          cmp = compareMinorUnits(a.limit_amount_minor, b.limit_amount_minor);
          break;
        case "note":
          cmp = compareStrings(a.note, b.note, collator);
          break;
      }
      if (cmp === 0) {
        cmp = compareStrings(a.subtype_label, b.subtype_label, collator);
      }
      return cmp * dir;
    });
    return filtered;
  }, [collator, filteredLimits, limitsQuery, limitsSort.sortCol, limitsSort.sortDir, t]);

  const sheetEntries = useMemo(() => {
    const q = entriesQuery.trim().toLowerCase();
    const filtered = filteredEntries.filter((entry) => {
      if (!q) return true;
      return [
        entry.contributed_on,
        entry.account_name,
        entry.primary_owner_name ?? "",
        entry.subtype_label ?? "",
        entry.source,
        entry.notes ?? "",
      ]
        .join(" ")
        .toLowerCase()
        .includes(q);
    });
    const dir = entriesSort.sortDir === "asc" ? 1 : -1;
    filtered.sort((a, b) => {
      let cmp = 0;
      switch (entriesSort.sortCol) {
        case "date":
          cmp = compareStrings(a.contributed_on, b.contributed_on, collator);
          break;
        case "account":
          cmp = compareStrings(a.account_name, b.account_name, collator);
          break;
        case "person":
          cmp = compareStrings(a.primary_owner_name, b.primary_owner_name, collator);
          break;
        case "subtype":
          cmp = compareStrings(a.subtype_label, b.subtype_label, collator);
          break;
        case "source":
          cmp = compareStrings(a.source, b.source, collator);
          break;
        case "amount":
          cmp = compareMinorUnits(a.amount_minor, b.amount_minor);
          break;
        case "notes":
          cmp = compareStrings(a.notes, b.notes, collator);
          break;
      }
      if (cmp === 0) {
        cmp = a.id - b.id;
      }
      return cmp * dir;
    });
    return filtered;
  }, [collator, entriesQuery, entriesSort.sortCol, entriesSort.sortDir, filteredEntries]);

  const sheetRoomsMetrics = useMemo(
    () => computeHouseholdContributionMetrics(sheetRooms),
    [sheetRooms],
  );

  const sheetEntriesTotal = useMemo(() => {
    const targetCurrency = reportingCurrency.trim().toUpperCase();
    let total = 0n;
    let includedCount = 0;
    for (const entry of sheetEntries) {
      const linkedAccount = accountsById.get(entry.account_id);
      if (
        linkedAccount &&
        linkedAccount.currency &&
        linkedAccount.currency.trim().toUpperCase() !== targetCurrency
      ) {
        continue;
      }
      const parsed = parseStrictBigInt(entry.amount_minor);
      if (parsed !== null) {
        total += parsed;
        includedCount += 1;
      }
    }
    return {
      totalMinor: includedCount > 0 ? total.toString() : null,
      includedCount,
    };
  }, [accountsById, reportingCurrency, sheetEntries]);

  const buildRoomsTsv = useCallback(
    () => {
      const keep = ROOMS_TSV_COLUMN_IDS.map((colId) => roomsCols.isVisible(colId));
      return {
        headers: [
          t("sheet-col-person"),
          t("sheet-col-subtype"),
          t("sheet-col-type"),
          t("ctr-room-employee-used"),
          t("ctr-room-limit"),
          t("ctr-room-remaining"),
          t("sheet-col-used-pct"),
          t("ctr-room-employer-total"),
          t("ctr-room-rollover-total"),
          t("sheet-col-status"),
        ].filter((_, index) => keep[index]),
        rows: sheetRooms.map((room) =>
          [
            room.person_name,
            room.subtype_label,
            localizeKind(room.account_kind, t),
            formatMoney(room.employee_used_minor, reportingCurrency, reportingScale),
            room.limit_amount_minor != null
              ? formatMoney(room.limit_amount_minor, reportingCurrency, reportingScale)
              : t("ctr-room-limit-none"),
            room.remaining_room_minor != null
              ? formatMoney(room.remaining_room_minor, reportingCurrency, reportingScale)
              : t("ctr-room-limit-none"),
            room.percent_used_bps != null ? formatBpsPercent(room.percent_used_bps) : dash,
            formatMoney(room.employer_total_minor, reportingCurrency, reportingScale),
            formatMoney(room.rollover_total_minor, reportingCurrency, reportingScale),
            room.over_limit
              ? t("ctr-warn-over-limit")
              : room.at_100_percent
                ? t("ctr-warn-at-100")
                : room.at_90_percent
                  ? t("ctr-warn-at-90")
                  : t("ctr-dash-status-room-left"),
          ].filter((_, index) => keep[index]),
        ),
      };
    },
    [dash, formatMoney, reportingCurrency, reportingScale, roomsCols, sheetRooms, t],
  );

  const buildLimitsTsv = useCallback(
    () => {
      const keep = LIMITS_TSV_COLUMN_IDS.map((colId) => limitsCols.isVisible(colId));
      return {
        headers: [
          t("sheet-col-person"),
          t("sheet-col-subtype"),
          t("sheet-col-type"),
          t("ctr-limit-amount"),
          t("sheet-col-notes"),
        ].filter((_, index) => keep[index]),
        rows: sheetLimits.map((lim) =>
          [
            lim.person_name,
            lim.subtype_label,
            localizeKind(lim.account_kind, t),
            formatMoney(lim.limit_amount_minor, reportingCurrency, reportingScale),
            (lim.note ?? "").trim() || dash,
          ].filter((_, index) => keep[index]),
        ),
      };
    },
    [dash, formatMoney, limitsCols, reportingCurrency, reportingScale, sheetLimits, t],
  );

  const buildEntriesTsv = useCallback(
    () => {
      const keep = ENTRIES_TSV_COLUMN_IDS.map((colId) => entriesCols.isVisible(colId));
      return {
        headers: [
          t("sheet-col-date"),
          t("sheet-col-account"),
          t("sheet-col-person"),
          t("sheet-col-subtype"),
          t("ctr-entry-source"),
          t("sheet-col-amount"),
          t("sheet-col-notes"),
        ].filter((_, index) => keep[index]),
        rows: sheetEntries.map((entry) =>
          [
            formatDate(entry.contributed_on),
            entry.account_name,
            entry.primary_owner_name || dash,
            entry.subtype_label || dash,
            localizeSource(entry.source),
            formatMoney(entry.amount_minor, reportingCurrency, reportingScale),
            (entry.notes ?? "").trim() || dash,
          ].filter((_, index) => keep[index]),
        ),
      };
    },
    [
      dash,
      entriesCols,
      formatDate,
      formatMoney,
      localizeSource,
      reportingCurrency,
      reportingScale,
      sheetEntries,
      t,
    ],
  );

  /** Visible columns before the first total column; the totals label spans them. */
  const roomsTotalsLabelSpan = leadingSpan(roomsCols.visibleIds, [
    "used",
    "limit",
    "remaining",
    "employer",
    "rollover",
  ]);
  const limitsTotalsLabelSpan = leadingSpan(limitsCols.visibleIds, ["limit"]);
  const entriesTotalsLabelSpan = leadingSpan(entriesCols.visibleIds, ["amount"]);
  /** Trailing blank footer cell: the column before Actions plus Actions itself. */

  const parsedTodayYear = useMemo(() => {
    const match = /^(\d{4})/.exec(today.trim());
    if (!match) return null;
    const yr = Number(match[1]);
    return Number.isInteger(yr) && yr >= 1970 && yr <= 2200 ? yr : null;
  }, [today]);
  const isCurrentTaxYear = parsedTodayYear !== null && taxYear === parsedTodayYear;
  const selectedPersonName = selectedPersonId === null ? undefined : peopleById.get(selectedPersonId)?.preferred_name;
  const visibleCount = tab === "rooms" ? filteredRooms.length
    : tab === "limits" ? filteredLimits.length : filteredEntries.length;

  const activeTabPersonSummary = useMemo(() => {
    if (tab === "rooms") {
      return { totalCount: overview.rooms.length, countsByPersonId: personCounts };
    }
    if (tab === "limits") {
      const counts = new Map<number, number>();
      for (const limit of overview.limits) {
        counts.set(limit.person_id, (counts.get(limit.person_id) ?? 0) + 1);
      }
      return { totalCount: overview.limits.length, countsByPersonId: counts };
    }
    const counts = new Map<number, number>();
    const ownerByAccount = new Map(accounts.map((a) => [a.id, a.owner_ids[0]]));
    for (const entry of overview.entries) {
      const ownerId = entry.primary_owner_id ?? ownerByAccount.get(entry.account_id);
      if (ownerId != null) {
        counts.set(ownerId, (counts.get(ownerId) ?? 0) + 1);
      }
    }
    return { totalCount: overview.entries.length, countsByPersonId: counts };
  }, [accounts, overview.entries, overview.limits, overview.rooms.length, personCounts, tab]);

  useReportGlobalPersonCounts(
    activeTabPersonSummary.totalCount,
    activeTabPersonSummary.countsByPersonId,
  );

  return (
    <section className="screen-shell screen-shell--fixed" data-testid="contributions-screen">
      <ScreenHeader
        collapsible
        compactSummary={
          <>
            <span className="tag-badge">{taxYear}</span>
            {selectedPersonName && <span className="tag-badge">{selectedPersonName}</span>}
            <span className="tag-badge">{t("register-row-count", { count: visibleCount })}</span>
            <HeaderSummaryAmount
              label={t("contrib-kpi-contributed")}
              getMinor={() => computeHouseholdContributionMetrics(filteredRooms).totalContributedMinor.toString()}
              currency={reportingCurrency}
              scale={reportingScale}
              maskAmounts={maskAmounts}
            />
            <HeaderSummaryAmount
              label={t("contrib-kpi-remaining")}
              getMinor={() => {
                const metrics = computeHouseholdContributionMetrics(filteredRooms);
                return metrics.hasAnyCap ? metrics.totalRemainingMinor.toString() : null;
              }}
              currency={reportingCurrency}
              scale={reportingScale}
              maskAmounts={maskAmounts}
            />
          </>
        }
        title={t("ctr-title")}
        subtitle={t("ctr-subtitle")}
        actions={
          <div className="row-wrap">
            <CollapsibleHeaderSection>
              <div
                className="month-stepper"
                role="group"
                aria-label={t("contrib-year-stepper-aria")}
                data-testid="contrib-year-stepper"
              >
                <button
                  type="button"
                  className="month-stepper-btn"
                  disabled={taxYear <= MIN_CONTRIB_TAX_YEAR}
                  onClick={() => onChangeTaxYear(Math.max(MIN_CONTRIB_TAX_YEAR, taxYear - 1))}
                  aria-label={t("contrib-year-prev")}
                  title={t("contrib-year-prev")}
                  data-testid="contrib-year-prev"
                >
                  <span aria-hidden="true">&lsaquo;</span> {t("contrib-year-prev")}
                </button>
                <div className="month-stepper-pickers">
                  <YearStepperInput
                    min={1970}
                    max={2200}
                    value={taxYear}
                    ariaLabel={t("ctr-tax-year")}
                    onCommit={onChangeTaxYear}
                  />
                </div>
                <button
                  type="button"
                  className="month-stepper-btn"
                  disabled={taxYear >= MAX_CONTRIB_TAX_YEAR}
                  onClick={() => onChangeTaxYear(Math.min(MAX_CONTRIB_TAX_YEAR, taxYear + 1))}
                  aria-label={t("contrib-year-next")}
                  title={t("contrib-year-next")}
                  data-testid="contrib-year-next"
                >
                  {t("contrib-year-next")} <span aria-hidden="true">&rsaquo;</span>
                </button>
                <button
                  type="button"
                  className="month-stepper-current"
                  disabled={isCurrentTaxYear || parsedTodayYear === null}
                  onClick={() => {
                    if (parsedTodayYear !== null) {
                      onChangeTaxYear(parsedTodayYear);
                    }
                  }}
                  aria-label={t("contrib-year-current")}
                  title={t("contrib-year-current")}
                  data-testid="contrib-year-current"
                >
                  {t("contrib-year-current")}
                </button>
              </div>
              <ContributionDeadlinePill taxYear={taxYear} today={today} />
            </CollapsibleHeaderSection>
            <LedgerWriteButton
              type="button"
              className="btn-primary"
              disabled={seedBusy}
              onClick={() => void handleSeedStarterLimits()}
              data-testid="ctr-seed-starter-btn"
            >
              {t("ctr-seed-starter")}
            </LedgerWriteButton>
            {onChangeViewMode && (
              <ViewModeToggle
                mode={viewMode}
                onChange={onChangeViewMode}
                testId="contributions-view-mode"
              />
            )}
          </div>
        }
      />

      {overview.starter_notice_visible && (
        <StatusBanner
          banner={{ kind: "warning", text: t("ctr-starter-notice-title") }}
          role="alert"
          testId="ctr-starter-notice"
          actions={
            <LedgerWriteButton
              type="button"
              className="btn-sm"
              disabled={seedBusy}
              onClick={() => void handleDismissStarterNotice()}
              data-testid="ctr-starter-notice-dismiss"
            >
              {t("ctr-starter-notice-dismiss")}
            </LedgerWriteButton>
          }
        >
          <div className="banner-stack">
            <strong>{t("ctr-starter-notice-title")}</strong>
            <span>{t("ctr-starter-notice-body")}</span>
          </div>
        </StatusBanner>
      )}

      <StatusBanner banner={banner} onDismiss={() => setBanner(null)} testId="ctr-banner" />

      <CollapsibleHeaderSection>
        {!globalPersonFilter?.hideLocalPersonFilter && (filterPeople.length > 0 || ignoredPeople.length > 0) && (
          <div className="screen-filter-bar contrib-person-filter-bar" data-testid="contrib-person-filter-bar">
            {!globalPersonFilter?.hideLocalPersonFilter && filterPeople.length > 0 && (
              <PersonFilterBar
                people={filterPeople}
                selectedPersonId={selectedPersonId}
                allLabel={t("register-person-all")}
                ariaLabel={t("nav-people")}
                toggleOffOnReselect={true}
                chipDataAttr="person"
                testId="contrib-person-filter"
                totalCount={activeTabPersonSummary.totalCount}
                countsByPersonId={activeTabPersonSummary.countsByPersonId}
                onSelectPerson={handleSelectPerson}
                onPersonContextMenu={(e, person) => openContextMenu(e, [
                  buildIgnorePersonAction(person.id, person.preferred_name),
                ])}
              />
            )}
            {ignoredPeople.length > 0 && (
              <div className="chip-group">
                <button
                  type="button"
                  className="chip person-filter-toggle-empty"
                  data-testid="contrib-ignored-people-toggle"
                  aria-expanded={showIgnoredPeople}
                  onClick={() => setShowIgnoredPeople((show) => !show)}
                >
                  {t("contrib-ignored-count", { count: ignoredPeople.length })}
                </button>
                {showIgnoredPeople && ignoredPeople.map((person) => {
                  const entries = [{
                    id: "unignore-person",
                    label: t("contrib-unignore-person", { name: person.preferred_name }),
                    onSelect: () => changeIgnored([...ignored].filter((id) => id !== person.id)),
                  }];
                  return (
                    <button
                      key={person.id}
                      type="button"
                      className="chip"
                      data-testid={`contrib-ignored-chip-${person.id}`}
                      aria-haspopup="menu"
                      onClick={(e) => openMenuAtElement(e.currentTarget, entries)}
                      onContextMenu={(e) => openContextMenu(e, entries)}
                    >
                      {person.preferred_name}
                    </button>
                  );
                })}
                {showIgnoredPeople && ignoredPeople.length > 1 && (
                  <button type="button" className="chip" onClick={() => changeIgnored([])}>
                    {t("contrib-unignore-all")}
                  </button>
                )}
              </div>
            )}
          </div>
        )}

        {(bucketCounts.buckets.length > 0 || bucketFilter !== "all") && (
          <div className="budget-bills-filter-bar" data-testid="contrib-bucket-filter-bar">
            <div className="budget-bills-filter-controls">
              <div
                className="budget-filter-group"
                role="group"
                aria-label={t("contrib-filter-bucket-aria")}
                data-testid="contrib-bucket-filter"
              >
                <button
                  type="button"
                  className={
                    bucketFilter === "all"
                      ? "sub-filter-pill sub-filter-pill--active"
                      : "sub-filter-pill"
                  }
                  aria-pressed={bucketFilter === "all"}
                  data-testid="contrib-bucket-filter-all"
                  onClick={() => handleSelectBucket("all")}
                >
                  <span>{t("contrib-filter-all")}</span>
                  <span
                    className="sub-filter-count mono-num"
                    data-testid="contrib-bucket-filter-all-count"
                  >
                    {formatInt(bucketCounts.all)}
                  </span>
                </button>
                {bucketCounts.buckets.map((bucket) => {
                  const active = bucketFilter === bucket.key;
                  return (
                    <button
                      key={bucket.key}
                      type="button"
                      className={
                        active ? "sub-filter-pill sub-filter-pill--active" : "sub-filter-pill"
                      }
                      aria-pressed={active}
                      data-testid={`contrib-bucket-filter-${bucket.key}`}
                      onClick={() => handleSelectBucket(active ? "all" : bucket.key)}
                    >
                      <span>{bucket.label}</span>
                      <span
                        className="sub-filter-count mono-num"
                        data-testid={`contrib-bucket-filter-${bucket.key}-count`}
                      >
                        {formatInt(bucket.count)}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {hasActiveFilters && (
              <div className="budget-bills-filter-meta" data-testid="contrib-filter-meta">
                <span
                  className="budget-bills-count mono-num"
                  data-testid="contrib-filter-showing-count"
                >
                  {t("contrib-filter-showing-count", {
                    shown: filteredRooms.length,
                    total: overview.rooms.length,
                  })}
                </span>
                <button
                  type="button"
                  className="btn-sm"
                  data-testid="contrib-clear-filters"
                  onClick={handleClearFilters}
                >
                  {t("contrib-filter-clear")}
                </button>
              </div>
            )}
          </div>
        )}

        <ContributionsHeaderKpi
          rooms={filteredRooms}
          reportingCurrency={reportingCurrency}
          reportingScale={reportingScale}
          maskAmounts={maskAmounts}
        />
      </CollapsibleHeaderSection>

      <TabBar
        ariaLabel={t("ctr-title")}
        activeTab={tab}
        tabs={[
          { id: "rooms" as const, label: t("ctr-tab-rooms"), count: filteredRooms.length },
          { id: "limits" as const, label: t("ctr-tab-limits"), count: filteredLimits.length },
          { id: "entries" as const, label: t("ctr-tab-entries"), count: filteredEntries.length },
        ]}
        onSelect={setTab}
      />

      <div className="nw-scroll">
        {tab === "rooms" && (
          <>
            {overview.rooms.length === 0 ? (
              <EmptyState message={t("ctr-rooms-empty")} />
            ) : filteredRooms.length === 0 ? (
              <EmptyState
                variant="filtered"
                testId="contrib-rooms-filter-empty"
                message={t("contrib-filter-rooms-empty")}
                actionLabel={t("contrib-filter-clear")}
                actionTestId="contrib-rooms-empty-clear-filters"
                onAction={handleClearFilters}
              />
            ) : viewMode === "spreadsheet" ? (
              <div className="spreadsheet-section" data-testid="contributions-rooms-spreadsheet">
                <SpreadsheetToolbar
                  query={roomsQuery}
                  onQueryChange={setRoomsQuery}
                  rowCount={sheetRooms.length}
                  totalCount={overview.rooms.length}
                  onCopyTsv={buildRoomsTsv}
                  maskAmounts={maskAmounts}
                  testId="ctr-rooms-sheet-toolbar"
                >
                  {roomsCols.button}
                </SpreadsheetToolbar>
                {roomsCols.panel}
                <SpreadsheetScrollFrame>
                  <table className="spreadsheet-table" data-spreadsheet-table="contributions-rooms">
                    <thead>
                      <tr onContextMenu={roomsCols.onHeaderContextMenu}>
                        {roomsCols.visibleIds.map((colId) => {
                          switch (colId) {
                            case "person":
                              return <SortableHeader key={colId} column="person" label={t("sheet-col-person")} activeCol={roomsSort.sortCol} direction={roomsSort.sortDir} onSort={roomsSort.toggleSort} className="spreadsheet-col-sticky" />;
                            case "subtype":
                              return <SortableHeader key={colId} column="subtype" label={t("sheet-col-subtype")} activeCol={roomsSort.sortCol} direction={roomsSort.sortDir} onSort={roomsSort.toggleSort} />;
                            case "kind":
                              return <SortableHeader key={colId} column="kind" label={t("sheet-col-type")} activeCol={roomsSort.sortCol} direction={roomsSort.sortDir} onSort={roomsSort.toggleSort} />;
                            case "used":
                              return <SortableHeader key={colId} column="used" label={t("ctr-room-employee-used")} activeCol={roomsSort.sortCol} direction={roomsSort.sortDir} onSort={roomsSort.toggleSort} numeric />;
                            case "limit":
                              return <SortableHeader key={colId} column="limit" label={t("ctr-room-limit")} activeCol={roomsSort.sortCol} direction={roomsSort.sortDir} onSort={roomsSort.toggleSort} numeric />;
                            case "remaining":
                              return <SortableHeader key={colId} column="remaining" label={t("ctr-room-remaining")} activeCol={roomsSort.sortCol} direction={roomsSort.sortDir} onSort={roomsSort.toggleSort} numeric />;
                            case "pct":
                              return <SortableHeader key={colId} column="pct" label={t("sheet-col-used-pct")} activeCol={roomsSort.sortCol} direction={roomsSort.sortDir} onSort={roomsSort.toggleSort} numeric />;
                            case "employer":
                              return <SortableHeader key={colId} column="employer" label={t("ctr-room-employer-total")} activeCol={roomsSort.sortCol} direction={roomsSort.sortDir} onSort={roomsSort.toggleSort} numeric />;
                            case "rollover":
                              return <SortableHeader key={colId} column="rollover" label={t("ctr-room-rollover-total")} activeCol={roomsSort.sortCol} direction={roomsSort.sortDir} onSort={roomsSort.toggleSort} numeric />;
                            case "status":
                              return <th key={colId} scope="col">{t("sheet-col-status")}</th>;
                            case "actions":
                              return <th key={colId} scope="col" className="spreadsheet-th--actions">{t("sheet-col-actions")}</th>;
                            default:
                              return null;
                          }
                        })}
                      </tr>
                    </thead>
                    <tbody>
                      {sheetRooms.length === 0 ? (
                        <tr>
                          <td colSpan={roomsCols.visibleCount} className="spreadsheet-empty-cell">
                            {t("sheet-empty")}
                          </td>
                        </tr>
                      ) : (
                        sheetRooms.map((room) => {
                          const roomKey = `${room.person_id}-${room.subtype_id}`;
                          const accent = peopleById.get(room.person_id)?.color || "var(--accent)";
                          return (
                            <tr
                              key={roomKey}
                              className="spreadsheet-row row-owner-bar"
                              style={{ "--owner-accent": accent } as CSSProperties}
                              data-testid={`ctr-room-${roomKey}`}
                              onContextMenu={(e) => openRoomContextMenu(e, room)}
                            >
                              {roomsCols.visibleIds.map((colId) => {
                                switch (colId) {
                                  case "person":
                                    return (
                                      <td key={colId} className="spreadsheet-col-sticky spreadsheet-cell-nowrap">
                                        <span className="spreadsheet-owner-cell">
                                          <span className="owner-dot" style={{ background: accent }} aria-hidden="true" />
                                          <strong>{room.person_name}</strong>
                                        </span>
                                      </td>
                                    );
                                  case "subtype":
                                    return (
                                      <td key={colId} className="spreadsheet-cell-nowrap">{room.subtype_label}</td>
                                    );
                                  case "kind":
                                    return (
                                      <td key={colId} className="spreadsheet-cell-nowrap">{localizeKind(room.account_kind, t)}</td>
                                    );
                                  case "used":
                                    return (
                                      <td key={colId} className="spreadsheet-td--num" data-testid={`ctr-room-emp-${roomKey}`}>
                                        <MaskedMoneyValue valueMinor={room.employee_used_minor} currency={reportingCurrency} scale={reportingScale} maskAmounts={maskAmounts} />
                                      </td>
                                    );
                                  case "limit":
                                    return (
                                      <td key={colId} className="spreadsheet-td--num" data-testid={`ctr-room-limit-${roomKey}`}>
                                        {room.limit_amount_minor != null ? (
                                          <MaskedMoneyValue valueMinor={room.limit_amount_minor} currency={reportingCurrency} scale={reportingScale} maskAmounts={maskAmounts} />
                                        ) : (
                                          <span className="spreadsheet-muted">{t("ctr-room-limit-none")}</span>
                                        )}
                                      </td>
                                    );
                                  case "remaining":
                                    return (
                                      <td key={colId} className="spreadsheet-td--num" data-testid={`ctr-room-rem-${roomKey}`}>
                                        {room.remaining_room_minor != null ? (
                                          <MaskedMoneyValue valueMinor={room.remaining_room_minor} currency={reportingCurrency} scale={reportingScale} maskAmounts={maskAmounts} />
                                        ) : (
                                          <span className="spreadsheet-muted">{t("ctr-room-limit-none")}</span>
                                        )}
                                      </td>
                                    );
                                  case "pct":
                                    return (
                                      <td key={colId} className="spreadsheet-td--num mono-num" data-testid={`ctr-room-pct-${roomKey}`}>
                                        {room.percent_used_bps != null ? (
                                          <MaskedPercentValue
                                            value={formatBpsPercent(room.percent_used_bps)}
                                            maskAmounts={maskAmounts}
                                          />
                                        ) : (
                                          dash
                                        )}
                                      </td>
                                    );
                                  case "employer":
                                    return (
                                      <td key={colId} className="spreadsheet-td--num" data-testid={`ctr-room-er-${roomKey}`}>
                                        <MaskedMoneyValue valueMinor={room.employer_total_minor} currency={reportingCurrency} scale={reportingScale} maskAmounts={maskAmounts} />
                                      </td>
                                    );
                                  case "rollover":
                                    return (
                                      <td key={colId} className="spreadsheet-td--num" data-testid={`ctr-room-ro-${roomKey}`}>
                                        <MaskedMoneyValue valueMinor={room.rollover_total_minor} currency={reportingCurrency} scale={reportingScale} maskAmounts={maskAmounts} />
                                      </td>
                                    );
                                  case "status":
                                    return (
                                      <td key={colId} className="spreadsheet-cell-nowrap">
                                        {maskAmounts ? (
                                          <span className="spreadsheet-muted" data-masked="true">
                                            {dash}
                                          </span>
                                        ) : room.over_limit ? (
                                          <span className="status-badge status-badge--stale" data-testid={`ctr-room-warn-${roomKey}`}>
                                            {t("ctr-warn-over-limit")}
                                          </span>
                                        ) : room.at_100_percent ? (
                                          <span className="status-badge status-badge--aging" data-testid={`ctr-room-warn-${roomKey}`}>
                                            {t("ctr-warn-at-100")}
                                          </span>
                                        ) : room.at_90_percent ? (
                                          <span className="status-badge status-badge--aging" data-testid={`ctr-room-warn-${roomKey}`}>
                                            {t("ctr-warn-at-90")}
                                          </span>
                                        ) : (
                                          <span className="badge badge--fresh">{t("ctr-dash-status-room-left")}</span>
                                        )}
                                      </td>
                                    );
                                  case "actions":
                                    return (
                                      <td key={colId} className="spreadsheet-td--actions">
                                        <div className="spreadsheet-action-group">
                                          <LedgerWriteButton
                                            type="button"
                                            className="spreadsheet-action-btn"
                                            disabled={eligibleAccounts.length === 0}
                                            data-testid={`contrib-quick-log-${roomKey}`}
                                            aria-label={t("contrib-quick-log-aria", {
                                              person: room.person_name,
                                              subtype: room.subtype_label,
                                            })}
                                            onClick={() => handleQuickLogContribution(room.person_id, room)}
                                          >
                                            {t("contrib-quick-log-btn")}
                                          </LedgerWriteButton>
                                          <LedgerWriteButton
                                            type="button"
                                            className="spreadsheet-action-btn"
                                            data-sheet-row-edit="true"
                                            data-testid={`ctr-room-edit-limit-${roomKey}`}
                                            onClick={() => handleQuickEditLimit(room)}
                                          >
                                            {t("ctr-room-edit-limit")}
                                          </LedgerWriteButton>
                                          <button
                                            type="button"
                                            className="spreadsheet-action-btn spreadsheet-action-btn--icon"
                                            title={t("sheet-more-actions")}
                                            aria-label={`${room.person_name} - ${room.subtype_label} ${t("sheet-more-actions")}`}
                                            aria-haspopup="menu"
                                            data-testid={`ctr-room-sheet-more-${roomKey}`}
                                            onClick={(e) => openMenuAtElement(e.currentTarget, buildRoomMenuEntries(room))}
                                          >
                                            ⋯
                                          </button>
                                        </div>
                                      </td>
                                    );
                                  default:
                                    return null;
                                }
                              })}
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                    {sheetRooms.length > 0 && (
                      <tfoot className="spreadsheet-tfoot" data-testid="contrib-rooms-sheet-tfoot">
                        <tr className="spreadsheet-totals-row">
                          {roomsCols.visibleIds.map((colId, index) => {
                            // The label cell spans the visible columns before the first total.
                            if (index < roomsTotalsLabelSpan) {
                              return index === 0 ? (
                                <td
                                  key={colId}
                                  className="spreadsheet-col-sticky"
                                  colSpan={roomsTotalsLabelSpan}
                                >
                                  <strong>{t("sheet-total-rows", { count: sheetRooms.length })}</strong>
                                </td>
                              ) : null;
                            }
                            switch (colId) {
                              case "used":
                                return (
                                  <td
                                    key={colId}
                                    className="spreadsheet-td--num mono-num"
                                    data-testid="contrib-rooms-sheet-total-contributed"
                                  >
                                    <MaskedMoneyValue
                                      valueMinor={sheetRoomsMetrics.totalContributedMinor.toString()}
                                      currency={reportingCurrency}
                                      scale={reportingScale}
                                      maskAmounts={maskAmounts}
                                    />
                                  </td>
                                );
                              case "limit":
                                return (
                                  <td
                                    key={colId}
                                    className="spreadsheet-td--num mono-num"
                                    data-testid="contrib-rooms-sheet-total-limit"
                                  >
                                    {sheetRoomsMetrics.hasAnyCap ? (
                                      <MaskedMoneyValue
                                        valueMinor={sheetRoomsMetrics.totalCapMinor.toString()}
                                        currency={reportingCurrency}
                                        scale={reportingScale}
                                        maskAmounts={maskAmounts}
                                      />
                                    ) : (
                                      <span className="spreadsheet-muted">{dash}</span>
                                    )}
                                  </td>
                                );
                              case "remaining":
                                return (
                                  <td
                                    key={colId}
                                    className="spreadsheet-td--num mono-num"
                                    data-testid="contrib-rooms-sheet-total-remaining"
                                  >
                                    {sheetRoomsMetrics.hasAnyCap ? (
                                      <MaskedMoneyValue
                                        valueMinor={sheetRoomsMetrics.totalRemainingMinor.toString()}
                                        currency={reportingCurrency}
                                        scale={reportingScale}
                                        maskAmounts={maskAmounts}
                                      />
                                    ) : (
                                      <span className="spreadsheet-muted">{dash}</span>
                                    )}
                                  </td>
                                );
                              case "employer":
                                return (
                                  <td key={colId} className="spreadsheet-td--num mono-num">
                                    <MaskedMoneyValue
                                      valueMinor={sumMinorUnits(sheetRooms.map((r) => r.employer_total_minor))}
                                      currency={reportingCurrency}
                                      scale={reportingScale}
                                      maskAmounts={maskAmounts}
                                    />
                                  </td>
                                );
                              case "rollover":
                                return (
                                  <td key={colId} className="spreadsheet-td--num mono-num">
                                    <MaskedMoneyValue
                                      valueMinor={sumMinorUnits(sheetRooms.map((r) => r.rollover_total_minor))}
                                      currency={reportingCurrency}
                                      scale={reportingScale}
                                      maskAmounts={maskAmounts}
                                    />
                                  </td>
                                );
                              default:
                                return <td key={colId} />;
                            }
                          })}
                        </tr>
                      </tfoot>
                    )}
                  </table>
                </SpreadsheetScrollFrame>
              </div>
            ) : (
              <div className="contrib-dashboard-grid" data-testid="ctr-dashboard-grid">
                {personDashboards.map((personSummary) => {
                  const cardStyle = {
                    "--row-owner-accent": personSummary.color,
                  } as CSSProperties;
                  const overallPctWidth = clampProgressPercent(personSummary.overallPercentBps);
                  const overallFillModifier = personSummary.anyOverLimit
                    ? " contrib-progress-fill--over"
                    : personSummary.atLimit
                      ? " contrib-progress-fill--done"
                      : personSummary.overallPercentBps != null &&
                          personSummary.overallPercentBps >= 9000
                        ? " contrib-progress-fill--warn"
                        : "";
                  const statusBadge = personSummary.anyOverLimit
                    ? { className: "status-badge status-badge--stale", label: t("ctr-dash-status-over") }
                    : personSummary.atLimit
                      ? { className: "status-badge status-badge--fresh", label: t("ctr-dash-status-at-limit") }
                      : personSummary.totalLimitMinor != null
                        ? { className: "status-badge status-badge--fresh", label: t("ctr-dash-status-room-left") }
                        : { className: "status-badge status-badge--unknown", label: t("ctr-dash-status-no-limit") };

                  return (
                    <article
                      key={personSummary.personId}
                      className="contrib-person-card"
                      style={cardStyle}
                      data-testid={`ctr-person-card-${personSummary.personId}`}
                    >
                      <div className="contrib-person-header">
                        <div className="row-wrap">
                          <span
                            className="owner-dot"
                            style={{ background: personSummary.color }}
                            aria-hidden="true"
                          />
                          <strong>{personSummary.personName}</strong>
                          {!maskAmounts && (
                            <span
                              className={statusBadge.className}
                              data-testid={`ctr-person-status-${personSummary.personId}`}
                            >
                              {statusBadge.label}
                            </span>
                          )}
                          {personSummary.overallPercentBps != null && (
                            <MaskedValue
                              value={t("ctr-room-percent-used", {
                                percent: formatBpsPercent(personSummary.overallPercentBps),
                              })}
                              masked={maskAmounts}
                              className="tag-badge mono-num"
                              testId={`ctr-person-pct-${personSummary.personId}`}
                            />
                          )}
                        </div>
                        <LedgerWriteButton
                          type="button"
                          className="btn-sm btn-primary"
                          disabled={eligibleAccounts.length === 0}
                          data-testid={`ctr-dash-log-${personSummary.personId}`}
                          onClick={() => handleQuickLogContribution(personSummary.personId)}
                        >
                          {t("ctr-dash-log-contribution")}
                        </LedgerWriteButton>
                      </div>

                      <div className="inv-amounts-row">
                        <div>
                          <div className="metric-label">{t("ctr-dash-ytd-total")}</div>
                          <div data-testid={`ctr-person-ytd-${personSummary.personId}`}>
                            <MaskedMoneyValue
                              valueMinor={personSummary.totalYtdMinor}
                              currency={reportingCurrency}
                              scale={reportingScale}
                              maskAmounts={maskAmounts}
                              className="text-strong"
                            />
                          </div>
                        </div>
                        <div>
                          <div className="metric-label">{t("ctr-dash-annual-limit")}</div>
                          <div data-testid={`ctr-person-limit-${personSummary.personId}`}>
                            {personSummary.totalLimitMinor != null ? (
                              <MaskedMoneyValue
                                valueMinor={personSummary.totalLimitMinor}
                                currency={reportingCurrency}
                                scale={reportingScale}
                                maskAmounts={maskAmounts}
                              />
                            ) : (
                              <span className="mono-num">{t("ctr-room-limit-none")}</span>
                            )}
                          </div>
                        </div>
                        <div>
                          <div className="metric-label">{t("ctr-dash-remaining")}</div>
                          <div data-testid={`ctr-person-rem-${personSummary.personId}`}>
                            {personSummary.totalRemainingMinor != null ? (
                              <MaskedMoneyValue
                                valueMinor={personSummary.totalRemainingMinor}
                                currency={reportingCurrency}
                                scale={reportingScale}
                                maskAmounts={maskAmounts}
                                className="text-strong"
                              />
                            ) : (
                              <span className="mono-num text-strong">{t("ctr-room-limit-none")}</span>
                            )}
                          </div>
                        </div>
                      </div>

                      <div
                        className="contrib-progress-track"
                        role="progressbar"
                        aria-label={`${personSummary.personName} ${t("ctr-tab-rooms")}`}
                        aria-valuenow={maskAmounts ? undefined : overallPctWidth}
                        aria-valuemin={0}
                        aria-valuemax={100}
                        data-masked={maskAmounts ? "true" : undefined}
                      >
                        <div
                          className={
                            maskAmounts
                              ? "contrib-progress-fill contrib-progress-fill--masked"
                              : `contrib-progress-fill${overallFillModifier}`
                          }
                          style={{ width: maskAmounts ? "100%" : `${overallPctWidth}%` }}
                        />
                      </div>

                      <div className="contrib-buckets-list">
                        {personSummary.rooms.map((room) => {
                          const roomKey = `${room.person_id}-${room.subtype_id}`;
                          const bucketPctWidth = clampProgressPercent(room.percent_used_bps);
                          const bucketFillModifier = room.over_limit
                            ? " contrib-progress-fill--over"
                            : room.at_100_percent
                              ? " contrib-progress-fill--done"
                              : room.at_90_percent
                                ? " contrib-progress-fill--warn"
                                : "";

                          return (
                            <div
                              key={roomKey}
                              className="contrib-bucket-row"
                              data-testid={`ctr-room-${roomKey}`}
                              onContextMenu={(e) => openRoomContextMenu(e, room)}
                            >
                              <div className="inv-card-header">
                                <div className="row-wrap">
                                  <strong>{room.subtype_label}</strong>
                                  <span className="tag-badge">
                                    {localizeKind(room.account_kind, t)}
                                  </span>
                                  {room.limit_seeded && (
                                    <span className="tag-badge">{t("ctr-badge-seeded")}</span>
                                  )}
                                  {room.percent_used_bps != null && (
                                    <MaskedValue
                                      value={t("ctr-room-percent-used", {
                                        percent: formatBpsPercent(room.percent_used_bps),
                                      })}
                                      masked={maskAmounts}
                                      className="tag-badge mono-num"
                                      testId={`ctr-room-pct-${roomKey}`}
                                    />
                                  )}
                                  {!maskAmounts &&
                                    (room.over_limit ? (
                                      <span
                                        className="status-badge status-badge--stale"
                                        data-testid={`ctr-room-warn-${roomKey}`}
                                      >
                                        <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
                                          <polygon points="5,1 9,9 1,9" fill="currentColor" />
                                        </svg>
                                        <span>{t("ctr-warn-over-limit")}</span>
                                      </span>
                                    ) : room.at_100_percent ? (
                                      <span
                                        className="status-badge status-badge--aging"
                                        data-testid={`ctr-room-warn-${roomKey}`}
                                      >
                                        <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
                                          <rect x="1.5" y="1.5" width="7" height="7" fill="currentColor" />
                                        </svg>
                                        <span>{t("ctr-warn-at-100")}</span>
                                      </span>
                                    ) : room.at_90_percent ? (
                                      <span
                                        className="status-badge status-badge--aging"
                                        data-testid={`ctr-room-warn-${roomKey}`}
                                      >
                                        <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
                                          <polygon points="5,1 9,5 5,9 1,5" fill="currentColor" />
                                        </svg>
                                        <span>{t("ctr-warn-at-90")}</span>
                                      </span>
                                    ) : null)}
                                </div>
                                <div className="contrib-room-header-actions">
                                  <LedgerWriteButton
                                    type="button"
                                    className="btn-sm btn-primary"
                                    disabled={eligibleAccounts.length === 0}
                                    data-testid={`contrib-quick-log-${roomKey}`}
                                    aria-label={t("contrib-quick-log-aria", {
                                      person: room.person_name,
                                      subtype: room.subtype_label,
                                    })}
                                    onClick={() => handleQuickLogContribution(room.person_id, room)}
                                  >
                                    {t("contrib-quick-log-btn")}
                                  </LedgerWriteButton>
                                  <LedgerWriteButton
                                    type="button"
                                    className="btn-sm"
                                    data-testid={`ctr-room-edit-limit-${roomKey}`}
                                    onClick={() => handleQuickEditLimit(room)}
                                  >
                                    {t("ctr-room-edit-limit")}
                                  </LedgerWriteButton>
                                </div>
                              </div>

                              <div
                                className="contrib-progress-track"
                                data-masked={maskAmounts ? "true" : undefined}
                              >
                                <div
                                  className={
                                    maskAmounts
                                      ? "contrib-progress-fill contrib-progress-fill--masked"
                                      : `contrib-progress-fill${bucketFillModifier}`
                                  }
                                  style={{ width: maskAmounts ? "100%" : `${bucketPctWidth}%` }}
                                />
                              </div>

                              <div className="inv-amounts-row">
                                <div>
                                  <div className="metric-label">{t("ctr-room-employee-used")}</div>
                                  <div data-testid={`ctr-room-emp-${roomKey}`}>
                                    <MaskedMoneyValue
                                      valueMinor={room.employee_used_minor}
                                      currency={reportingCurrency}
                                      scale={reportingScale}
                                      maskAmounts={maskAmounts}
                                      className="text-strong"
                                    />
                                  </div>
                                </div>
                                <div>
                                  <div className="metric-label">{t("ctr-room-limit")}</div>
                                  <div data-testid={`ctr-room-limit-${roomKey}`}>
                                    {room.limit_amount_minor != null ? (
                                      <MaskedMoneyValue
                                        valueMinor={room.limit_amount_minor}
                                        currency={reportingCurrency}
                                        scale={reportingScale}
                                        maskAmounts={maskAmounts}
                                      />
                                    ) : (
                                      <span className="mono-num">{t("ctr-room-limit-none")}</span>
                                    )}
                                  </div>
                                </div>
                                <div>
                                  <div className="metric-label">{t("ctr-room-remaining")}</div>
                                  <div data-testid={`ctr-room-rem-${roomKey}`}>
                                    {room.remaining_room_minor != null ? (
                                      <MaskedMoneyValue
                                        valueMinor={room.remaining_room_minor}
                                        currency={reportingCurrency}
                                        scale={reportingScale}
                                        maskAmounts={maskAmounts}
                                        className="text-strong"
                                      />
                                    ) : (
                                      <span className="mono-num text-strong">{t("ctr-room-limit-none")}</span>
                                    )}
                                  </div>
                                </div>
                                <div>
                                  <div className="metric-label">{t("ctr-room-employer-total")}</div>
                                  <div data-testid={`ctr-room-er-${roomKey}`}>
                                    <MaskedMoneyValue
                                      valueMinor={room.employer_total_minor}
                                      currency={reportingCurrency}
                                      scale={reportingScale}
                                      maskAmounts={maskAmounts}
                                    />
                                  </div>
                                </div>
                                <div>
                                  <div className="metric-label">{t("ctr-room-rollover-total")}</div>
                                  <div data-testid={`ctr-room-ro-${roomKey}`}>
                                    <MaskedMoneyValue
                                      valueMinor={room.rollover_total_minor}
                                      currency={reportingCurrency}
                                      scale={reportingScale}
                                      maskAmounts={maskAmounts}
                                    />
                                  </div>
                                </div>
                              </div>

                              {room.limit_note && <div className="field-hint">{room.limit_note}</div>}

                              {room.accounts.length > 0 && (
                                <div
                                  className="inv-detail-editor"
                                  data-testid={`ctr-room-accounts-${roomKey}`}
                                >
                                  <div
                                    style={{
                                      width: "100%",
                                      display: "flex",
                                      flexDirection: "column",
                                      gap: "6px",
                                    }}
                                  >
                                    <strong>{t("ctr-room-accounts-heading")}</strong>
                                    {room.accounts.map((acc) => (
                                      <div
                                        key={acc.account_id}
                                        className="quote-row"
                                        data-testid={`ctr-room-acc-${acc.account_id}`}
                                      >
                                        <strong>{acc.account_name}</strong>
                                        <MaskedValue
                                          value={t("ctr-room-account-ytd", {
                                            employee: formatMoney(
                                              acc.ytd_employee_minor,
                                              reportingCurrency,
                                              reportingScale,
                                            ),
                                            employer: formatMoney(
                                              acc.ytd_employer_minor,
                                              reportingCurrency,
                                              reportingScale,
                                            ),
                                            rollover: formatMoney(
                                              acc.ytd_rollover_minor,
                                              reportingCurrency,
                                              reportingScale,
                                            ),
                                          })}
                                          masked={maskAmounts}
                                          className="mono-num field-hint"
                                        />
                                      </div>
                                    ))}
                                  </div>
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </>
        )}

        {tab === "limits" && (
          <>
            <CollapsibleFormCard
              title={t("ctr-limit-add-title")}
              toggleLabel={
                limitFormExpanded
                  ? t("ctr-limit-form-toggle-hide")
                  : t("ctr-limit-form-toggle-add")
              }
              badgeText={editingLimitMode ? t("collapsible-editing-badge") : undefined}
              expanded={limitFormExpanded}
              onExpandedChange={(next) => {
                setLimitFormExpanded(next);
                if (!next) {
                  setEditingLimitMode(false);
                }
              }}
              testId="ctr-limit-form-card"
              toggleTestId="toggle-ctr-limit-form"
              lockEpoch={lockEpoch}
              autoFocusFirstInput={true}
            >
              <LedgerWriteForm
                onSubmit={(e) => void handleSaveLimit(e)}
                data-testid="ctr-limit-form"
              >
                <div className="inv-detail-editor inv-detail-editor--flush">
                <div className="field-group">
                  <label htmlFor="ctr-lim-person">{t("ctr-limit-person")}</label>
                  <select
                    id="ctr-lim-person"
                    value={limitPersonId}
                    onChange={(e) => setLimitPersonId(Number(e.target.value))}
                  >
                    {eligiblePeople.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.preferred_name}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="field-group">
                  <label htmlFor="ctr-lim-subtype">{t("ctr-limit-subtype")}</label>
                  <select
                    id="ctr-lim-subtype"
                    value={limitSubtypeId}
                    onChange={(e) => setLimitSubtypeId(Number(e.target.value))}
                  >
                    {subtypes.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.label} ({localizeKind(s.account_kind, t)})
                      </option>
                    ))}
                  </select>
                </div>
                <div className="field-group">
                  <label htmlFor="ctr-lim-amount">{t("ctr-limit-amount")}</label>
                  <input
                    id="ctr-lim-amount"
                    type="text"
                    required={!(editingLimitMode && noPeekInput.isHidden("ctr-lim-amount"))}
                    placeholder={
                      editingLimitMode && noPeekInput.isHidden("ctr-lim-amount")
                        ? "••••"
                        : undefined
                    }
                    value={
                      editingLimitMode && noPeekInput.isHidden("ctr-lim-amount") ? "" : limitAmount
                    }
                    onChange={(e) => {
                      noPeekInput.markEdited("ctr-lim-amount");
                      setLimitAmount(e.target.value);
                    }}
                  />
                </div>
                <div className="field-group">
                  <label htmlFor="ctr-lim-note">{t("ctr-limit-note")}</label>
                  <input
                    id="ctr-lim-note"
                    type="text"
                    value={limitNote}
                    onChange={(e) => setLimitNote(e.target.value)}
                  />
                </div>
                <button type="submit" className="btn-primary" disabled={limitBusy}>
                  {t("ctr-limit-save")}
                </button>
              </div>
              </LedgerWriteForm>
            </CollapsibleFormCard>

            {overview.limits.length === 0 ? (
              <EmptyState message={t("ctr-limits-empty", { year: taxYear })} />
            ) : filteredLimits.length === 0 ? (
              <EmptyState
                variant="filtered"
                testId="contrib-limits-filter-empty"
                message={t("contrib-filter-limits-empty")}
                actionLabel={t("contrib-filter-clear")}
                actionTestId="contrib-limits-empty-clear-filters"
                onAction={handleClearFilters}
              />
            ) : viewMode === "spreadsheet" ? (
              <div className="spreadsheet-section" data-testid="contributions-limits-spreadsheet">
                <SpreadsheetToolbar
                  query={limitsQuery}
                  onQueryChange={setLimitsQuery}
                  rowCount={sheetLimits.length}
                  totalCount={overview.limits.length}
                  onCopyTsv={buildLimitsTsv}
                  maskAmounts={maskAmounts}
                  testId="ctr-limits-sheet-toolbar"
                >
                  {limitsCols.button}
                </SpreadsheetToolbar>
                {limitsCols.panel}
                <SpreadsheetScrollFrame>
                  <table className="spreadsheet-table" data-spreadsheet-table="contributions-limits">
                    <thead>
                      <tr onContextMenu={limitsCols.onHeaderContextMenu}>
                        {limitsCols.visibleIds.map((colId) => {
                          switch (colId) {
                            case "person":
                              return <SortableHeader key={colId} column="person" label={t("sheet-col-person")} activeCol={limitsSort.sortCol} direction={limitsSort.sortDir} onSort={limitsSort.toggleSort} className="spreadsheet-col-sticky" />;
                            case "subtype":
                              return <SortableHeader key={colId} column="subtype" label={t("sheet-col-subtype")} activeCol={limitsSort.sortCol} direction={limitsSort.sortDir} onSort={limitsSort.toggleSort} />;
                            case "kind":
                              return <SortableHeader key={colId} column="kind" label={t("sheet-col-type")} activeCol={limitsSort.sortCol} direction={limitsSort.sortDir} onSort={limitsSort.toggleSort} />;
                            case "limit":
                              return <SortableHeader key={colId} column="limit" label={t("ctr-limit-amount")} activeCol={limitsSort.sortCol} direction={limitsSort.sortDir} onSort={limitsSort.toggleSort} numeric />;
                            case "note":
                              return <SortableHeader key={colId} column="note" label={t("sheet-col-notes")} activeCol={limitsSort.sortCol} direction={limitsSort.sortDir} onSort={limitsSort.toggleSort} />;
                            case "actions":
                              return <th key={colId} scope="col" className="spreadsheet-th--actions">{t("sheet-col-actions")}</th>;
                            default:
                              return null;
                          }
                        })}
                      </tr>
                    </thead>
                    <tbody>
                      {sheetLimits.length === 0 ? (
                        <tr>
                          <td colSpan={limitsCols.visibleCount} className="spreadsheet-empty-cell">
                            {t("sheet-empty")}
                          </td>
                        </tr>
                      ) : (
                        sheetLimits.map((lim) => (
                          <tr
                            key={lim.id}
                            className="spreadsheet-row"
                            data-testid={`ctr-limit-row-${lim.id}`}
                            onContextMenu={(e) => openLimitContextMenu(e, lim)}
                          >
                            {limitsCols.visibleIds.map((colId) => {
                              switch (colId) {
                                case "person":
                                  return (
                                    <td key={colId} className="spreadsheet-col-sticky spreadsheet-cell-nowrap">
                                      <LedgerWriteButton
                                        type="button"
                                        className="spreadsheet-link-btn"
                                        onClick={() => startEditLimit(lim)}
                                      >
                                        <span className="spreadsheet-name-text">{lim.person_name}</span>
                                      </LedgerWriteButton>
                                    </td>
                                  );
                                case "subtype":
                                  return (
                                    <td key={colId} className="spreadsheet-cell-nowrap">
                                      {lim.subtype_label}
                                      {lim.seeded && (
                                        <span className="spreadsheet-sub-meta"> · {t("ctr-badge-seeded")}</span>
                                      )}
                                    </td>
                                  );
                                case "kind":
                                  return (
                                    <td key={colId} className="spreadsheet-cell-nowrap">{localizeKind(lim.account_kind, t)}</td>
                                  );
                                case "limit":
                                  return (
                                    <td key={colId} className="spreadsheet-td--num">
                                      <MaskedMoneyValue valueMinor={lim.limit_amount_minor} currency={reportingCurrency} scale={reportingScale} maskAmounts={maskAmounts} />
                                    </td>
                                  );
                                case "note":
                                  return (
                                    <td key={colId} className="spreadsheet-cell-truncate" title={lim.note ?? undefined}>
                                      {lim.note?.trim() || <span className="spreadsheet-muted">{dash}</span>}
                                    </td>
                                  );
                                case "actions":
                                  return (
                                    <td key={colId} className="spreadsheet-td--actions">
                                      <div className="spreadsheet-action-group">
                                        <LedgerWriteButton
                                          type="button"
                                          className="spreadsheet-action-btn"
                                          onClick={() => startEditLimit(lim)}
                                        >
                                          {t("lp-prop-edit-btn")}
                                        </LedgerWriteButton>
                                        <LedgerWriteButton
                                          type="button"
                                          className="spreadsheet-action-btn spreadsheet-action-btn--danger"
                                          disabled={limitBusy}
                                          onClick={() => void handleDeleteLimit(lim.id)}
                                        >
                                          {t("nw-action-delete")}
                                        </LedgerWriteButton>
                                        <button
                                          type="button"
                                          className="spreadsheet-action-btn spreadsheet-action-btn--icon"
                                          title={t("sheet-more-actions")}
                                          aria-label={`${lim.person_name} - ${lim.subtype_label} ${t("sheet-more-actions")}`}
                                          aria-haspopup="menu"
                                          data-testid={`ctr-limit-sheet-more-${lim.id}`}
                                          onClick={(e) => openMenuAtElement(e.currentTarget, buildLimitMenuEntries(lim))}
                                        >
                                          ⋯
                                        </button>
                                      </div>
                                    </td>
                                  );
                                default:
                                  return null;
                              }
                            })}
                          </tr>
                        ))
                      )}
                    </tbody>
                    {sheetLimits.length > 0 && (
                      <tfoot className="spreadsheet-tfoot" data-testid="contrib-limits-sheet-tfoot">
                        <tr className="spreadsheet-totals-row">
                          {limitsCols.visibleIds.map((colId, index) => {
                            // The label cell spans the visible columns before the first total.
                            if (index < limitsTotalsLabelSpan) {
                              return index === 0 ? (
                                <td
                                  key={colId}
                                  className="spreadsheet-col-sticky"
                                  colSpan={limitsTotalsLabelSpan}
                                >
                                  <strong>{t("sheet-total-rows", { count: sheetLimits.length })}</strong>
                                </td>
                              ) : null;
                            }
                            switch (colId) {
                              case "limit":
                                return (
                                  <td key={colId} className="spreadsheet-td--num mono-num">
                                    <MaskedMoneyValue valueMinor={sumMinorUnits(sheetLimits.map((l) => l.limit_amount_minor))} currency={reportingCurrency} scale={reportingScale} maskAmounts={maskAmounts} />
                                  </td>
                                );
                              default:
                                return <td key={colId} />;
                            }
                          })}
                        </tr>
                      </tfoot>
                    )}
                  </table>
                </SpreadsheetScrollFrame>
              </div>
            ) : (
              filteredLimits.map((lim) => (
                <article
                  key={lim.id}
                  className="inv-card"
                  data-testid={`ctr-limit-row-${lim.id}`}
                  onContextMenu={(e) => openLimitContextMenu(e, lim)}
                >
                  <div className="inv-card-header">
                    <div className="row-wrap">
                      <strong>{lim.person_name}</strong>
                      <span className="tag-badge">{lim.subtype_label}</span>
                      <span className="tag-badge">{localizeKind(lim.account_kind, t)}</span>
                      <MaskedMoneyValue
                        valueMinor={lim.limit_amount_minor}
                        currency={reportingCurrency}
                        scale={reportingScale}
                        maskAmounts={maskAmounts}
                        className="mono-num text-strong"
                      />
                      {lim.seeded && <span className="tag-badge">{t("ctr-badge-seeded")}</span>}
                    </div>
                    <div className="btn-row">
                      <LedgerWriteButton
                        type="button"
                        className="btn-sm"
                        onClick={() => startEditLimit(lim)}
                      >
                        {t("lp-prop-edit-btn")}
                      </LedgerWriteButton>
                      <LedgerWriteButton
                        type="button"
                        className="btn-sm btn-danger"
                        disabled={limitBusy}
                        onClick={() => void handleDeleteLimit(lim.id)}
                      >
                        {t("nw-action-delete")}
                      </LedgerWriteButton>
                    </div>
                  </div>
                  {lim.note && <div className="field-hint">{lim.note}</div>}
                </article>
              ))
            )}
          </>
        )}

        {tab === "entries" && (
          <>
            <CollapsibleFormCard
              title={
                editingEntryId !== null ? t("ctr-entry-edit-title") : t("ctr-entry-add-title")
              }
              toggleLabel={
                entryFormExpanded
                  ? t("ctr-entry-form-toggle-hide")
                  : t("ctr-entry-form-toggle-add")
              }
              badgeText={
                editingEntryId !== null ? t("collapsible-editing-badge") : undefined
              }
              expanded={entryFormExpanded}
              onExpandedChange={(next) => {
                setEntryFormExpanded(next);
                if (!next && editingEntryId !== null) {
                  resetEntryForm();
                }
              }}
              testId="ctr-entry-form-card"
              toggleTestId="toggle-ctr-entry-form"
              lockEpoch={lockEpoch}
              autoFocusFirstInput={true}
            >
              <LedgerWriteForm
                ref={entryFormRef}
                onSubmit={(e) => void handleSubmitEntry(e)}
                data-testid="ctr-entry-form"
              >
                <div className="inv-detail-editor inv-detail-editor--flush">
                <div className="field-group">
                  <label htmlFor="ctr-ent-acct">{t("ctr-entry-account")}</label>
                  <select
                    id="ctr-ent-acct"
                    value={entryAccountId}
                    onChange={(e) => {
                      setQuickLogRoomKey(null);
                      setEntryAccountId(Number(e.target.value));
                    }}
                  >
                    {eligibleAccounts.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name} ({localizeKind(a.kind, t)})
                      </option>
                    ))}
                  </select>
                </div>
                <div className="field-group">
                  <label htmlFor="ctr-ent-date">{t("ctr-entry-date")}</label>
                  <DateInputWithToday
                    id="ctr-ent-date"
                    required
                    value={entryDate}
                    onChange={setEntryDate}
                    today={today}
                    todayTestId="ctr-ent-date-today"
                  />
                </div>
                <div className="field-group">
                  <label htmlFor="ctr-ent-year">{t("ctr-entry-tax-year")}</label>
                  <input
                    id="ctr-ent-year"
                    type="number"
                    required
                    value={entryTaxYear}
                    onChange={(e) => setEntryTaxYear(e.target.value)}
                  />
                </div>
                <div className="field-group">
                  <label htmlFor="ctr-ent-amount">{t("ctr-entry-amount")}</label>
                  <div className="contrib-amount-input-row">
                    <input
                      ref={entryAmountInputRef}
                      id="ctr-ent-amount"
                      type="text"
                      required={!(editingEntryId !== null && noPeekInput.isHidden(`ctr-ent-amount-${editingEntryId}`))}
                      placeholder={
                        editingEntryId !== null && noPeekInput.isHidden(`ctr-ent-amount-${editingEntryId}`)
                          ? "••••"
                          : undefined
                      }
                      value={
                        editingEntryId !== null && noPeekInput.isHidden(`ctr-ent-amount-${editingEntryId}`)
                          ? ""
                          : entryAmount
                      }
                      onChange={(e) => {
                        if (editingEntryId !== null) {
                          noPeekInput.markEdited(`ctr-ent-amount-${editingEntryId}`);
                        }
                        setEntryAmount(e.target.value);
                      }}
                    />
                    {activeEntryRemainingMinor !== null && !noPeekInput.strictNoPeek && (
                      <button
                        type="button"
                        className="contrib-fill-remaining-btn"
                        data-testid="contrib-fill-remaining-btn"
                        disabled={entryBusy}
                        onClick={() => {
                          setEntryAmount(
                            minorUnitsToEditableString(
                              activeEntryRemainingMinor.toString(),
                              reportingScale,
                            ),
                          );
                          entryAmountInputRef.current?.focus();
                        }}
                      >
                        {maskAmounts
                          ? t("contrib-fill-remaining-masked")
                          : t("contrib-fill-remaining", {
                              amount: formatMoney(
                                activeEntryRemainingMinor.toString(),
                                reportingCurrency,
                                reportingScale,
                              ),
                            })}
                      </button>
                    )}
                  </div>
                </div>
                <div className="field-group">
                  <label htmlFor="ctr-ent-source">{t("ctr-entry-source")}</label>
                  <select
                    id="ctr-ent-source"
                    value={entrySource}
                    onChange={(e) => setEntrySource(e.target.value)}
                  >
                    {CONTRIBUTION_SOURCES.map((s) => (
                      <option key={s.code} value={s.code}>
                        {t(s.labelKey)}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="field-group">
                  <label htmlFor="ctr-ent-notes">{t("col-notes")}</label>
                  <input
                    id="ctr-ent-notes"
                    type="text"
                    value={entryNotes}
                    onChange={(e) => setEntryNotes(e.target.value)}
                  />
                </div>
                <div className="btn-row">
                  {editingEntryId !== null && (
                    <button type="button" className="btn-subtle" disabled={entryBusy} onClick={resetEntryForm}>
                      {t("dialog-cancel")}
                    </button>
                  )}
                  <button type="submit" className="btn-primary" disabled={entryBusy} aria-busy={entryBusy || undefined}>
                    {t("dialog-save")}
                  </button>
                </div>
              </div>
              </LedgerWriteForm>
            </CollapsibleFormCard>

            {overview.entries.length === 0 ? (
              <EmptyState message={t("ctr-entries-empty", { year: taxYear })} />
            ) : filteredEntries.length === 0 ? (
              <EmptyState
                variant="filtered"
                testId="contrib-entries-filter-empty"
                message={t("contrib-filter-entries-empty")}
                actionLabel={t("contrib-filter-clear")}
                actionTestId="contrib-entries-empty-clear-filters"
                onAction={handleClearFilters}
              />
            ) : viewMode === "spreadsheet" ? (
              <div className="spreadsheet-section" data-testid="contributions-entries-spreadsheet">
                <SpreadsheetToolbar
                  query={entriesQuery}
                  onQueryChange={setEntriesQuery}
                  rowCount={sheetEntries.length}
                  totalCount={overview.entries.length}
                  onCopyTsv={buildEntriesTsv}
                  maskAmounts={maskAmounts}
                  testId="ctr-entries-sheet-toolbar"
                >
                  {entriesCols.button}
                </SpreadsheetToolbar>
                {entriesCols.panel}
                <SpreadsheetScrollFrame>
                  <table className="spreadsheet-table" data-spreadsheet-table="contributions-entries">
                    <thead>
                      <tr onContextMenu={entriesCols.onHeaderContextMenu}>
                        {entriesCols.visibleIds.map((colId) => {
                          switch (colId) {
                            case "date":
                              return <SortableHeader key={colId} column="date" label={t("sheet-col-date")} activeCol={entriesSort.sortCol} direction={entriesSort.sortDir} onSort={entriesSort.toggleSort} className="spreadsheet-col-sticky" />;
                            case "account":
                              return <SortableHeader key={colId} column="account" label={t("sheet-col-account")} activeCol={entriesSort.sortCol} direction={entriesSort.sortDir} onSort={entriesSort.toggleSort} />;
                            case "person":
                              return <SortableHeader key={colId} column="person" label={t("sheet-col-person")} activeCol={entriesSort.sortCol} direction={entriesSort.sortDir} onSort={entriesSort.toggleSort} />;
                            case "subtype":
                              return <SortableHeader key={colId} column="subtype" label={t("sheet-col-subtype")} activeCol={entriesSort.sortCol} direction={entriesSort.sortDir} onSort={entriesSort.toggleSort} />;
                            case "source":
                              return <SortableHeader key={colId} column="source" label={t("ctr-entry-source")} activeCol={entriesSort.sortCol} direction={entriesSort.sortDir} onSort={entriesSort.toggleSort} />;
                            case "amount":
                              return <SortableHeader key={colId} column="amount" label={t("sheet-col-amount")} activeCol={entriesSort.sortCol} direction={entriesSort.sortDir} onSort={entriesSort.toggleSort} numeric />;
                            case "notes":
                              return <SortableHeader key={colId} column="notes" label={t("sheet-col-notes")} activeCol={entriesSort.sortCol} direction={entriesSort.sortDir} onSort={entriesSort.toggleSort} />;
                            case "actions":
                              return <th key={colId} scope="col" className="spreadsheet-th--actions">{t("sheet-col-actions")}</th>;
                            default:
                              return null;
                          }
                        })}
                      </tr>
                    </thead>
                    <tbody>
                      {sheetEntries.length === 0 ? (
                        <tr>
                          <td colSpan={entriesCols.visibleCount} className="spreadsheet-empty-cell">
                            {t("sheet-empty")}
                          </td>
                        </tr>
                      ) : (
                        sheetEntries.map((entry) => (
                          <tr
                            key={entry.id}
                            className="spreadsheet-row"
                            data-testid={`ctr-entry-row-${entry.id}`}
                            onContextMenu={(e) => openEntryContextMenu(e, entry)}
                          >
                            {entriesCols.visibleIds.map((colId) => {
                              switch (colId) {
                                case "date":
                                  return (
                                    <td key={colId} className="spreadsheet-col-sticky spreadsheet-cell-nowrap mono-num">
                                      <LedgerWriteButton
                                        type="button"
                                        className="spreadsheet-link-btn mono-num"
                                        onClick={() => startEditEntry(entry)}
                                      >
                                        {formatDate(entry.contributed_on)}
                                      </LedgerWriteButton>
                                    </td>
                                  );
                                case "account":
                                  return (
                                    <td key={colId} className="spreadsheet-cell-nowrap">
                                      <strong>{entry.account_name}</strong>
                                      {!maskAmounts && entry.over_limit && (
                                        <span
                                          className="status-badge status-badge--stale"
                                          style={{ marginLeft: "6px" }}
                                          data-testid={`ctr-entry-over-limit-${entry.id}`}
                                        >
                                          {t("ctr-entry-over-limit-badge")}
                                        </span>
                                      )}
                                    </td>
                                  );
                                case "person":
                                  return (
                                    <td key={colId} className="spreadsheet-cell-nowrap">
                                      {entry.primary_owner_name || dash}
                                    </td>
                                  );
                                case "subtype":
                                  return (
                                    <td key={colId} className="spreadsheet-cell-nowrap">
                                      {entry.subtype_label || dash}
                                    </td>
                                  );
                                case "source":
                                  return (
                                    <td key={colId} className="spreadsheet-cell-nowrap">{localizeSource(entry.source)}</td>
                                  );
                                case "amount":
                                  return (
                                    <td key={colId} className="spreadsheet-td--num">
                                      <MaskedMoneyValue valueMinor={entry.amount_minor} currency={reportingCurrency} scale={reportingScale} maskAmounts={maskAmounts} />
                                    </td>
                                  );
                                case "notes":
                                  return (
                                    <td key={colId} className="spreadsheet-cell-truncate" title={entry.notes ?? undefined}>
                                      {entry.notes?.trim() || <span className="spreadsheet-muted">{dash}</span>}
                                    </td>
                                  );
                                case "actions":
                                  return (
                                    <td key={colId} className="spreadsheet-td--actions">
                                      <div className="spreadsheet-action-group">
                                        <LedgerWriteButton
                                          type="button"
                                          className="spreadsheet-action-btn"
                                          onClick={() => startEditEntry(entry)}
                                        >
                                          {t("lp-prop-edit-btn")}
                                        </LedgerWriteButton>
                                        <LedgerWriteButton
                                          type="button"
                                          className="spreadsheet-action-btn spreadsheet-action-btn--danger"
                                          disabled={entryBusy}
                                          onClick={() => void handleDeleteEntry(entry.id)}
                                        >
                                          {t("nw-action-delete")}
                                        </LedgerWriteButton>
                                        <button
                                          type="button"
                                          className="spreadsheet-action-btn spreadsheet-action-btn--icon"
                                          title={t("sheet-more-actions")}
                                          aria-label={`${entry.account_name} ${t("sheet-more-actions")}`}
                                          aria-haspopup="menu"
                                          data-testid={`ctr-entry-sheet-more-${entry.id}`}
                                          onClick={(e) => openMenuAtElement(e.currentTarget, buildEntryMenuEntries(entry))}
                                        >
                                          ⋯
                                        </button>
                                      </div>
                                    </td>
                                  );
                                default:
                                  return null;
                              }
                            })}
                          </tr>
                        ))
                      )}
                    </tbody>
                    {sheetEntries.length > 0 && (
                      <tfoot className="spreadsheet-tfoot" data-testid="contrib-entries-sheet-tfoot">
                        <tr className="spreadsheet-totals-row">
                          {entriesCols.visibleIds.map((colId, index) => {
                            // The label cell spans the visible columns before the first total.
                            if (index < entriesTotalsLabelSpan) {
                              return index === 0 ? (
                                <td
                                  key={colId}
                                  className="spreadsheet-col-sticky"
                                  colSpan={entriesTotalsLabelSpan}
                                >
                                  <strong>{t("sheet-total-rows", { count: sheetEntries.length })}</strong>
                                </td>
                              ) : null;
                            }
                            switch (colId) {
                              case "amount":
                                return (
                                  <td
                                    key={colId}
                                    className="spreadsheet-td--num mono-num"
                                    data-testid="contrib-entries-sheet-total-amount"
                                  >
                                    {sheetEntriesTotal.totalMinor !== null ? (
                                      <MaskedMoneyValue
                                        valueMinor={sheetEntriesTotal.totalMinor}
                                        currency={reportingCurrency}
                                        scale={reportingScale}
                                        maskAmounts={maskAmounts}
                                      />
                                    ) : (
                                      <span className="spreadsheet-muted">{dash}</span>
                                    )}
                                  </td>
                                );
                              default:
                                return <td key={colId} />;
                            }
                          })}
                        </tr>
                      </tfoot>
                    )}
                  </table>
                </SpreadsheetScrollFrame>
              </div>
            ) : (
              filteredEntries.map((entry) => (
                <article
                  key={entry.id}
                  className="inv-card"
                  data-testid={`ctr-entry-row-${entry.id}`}
                  onContextMenu={(e) => openEntryContextMenu(e, entry)}
                >
                  <div className="inv-card-header">
                    <div className="row-wrap">
                      <strong>{entry.account_name}</strong>
                      {entry.subtype_label && (
                        <span className="tag-badge">{entry.subtype_label}</span>
                      )}
                      <span className="tag-badge">{localizeSource(entry.source)}</span>
                      <MaskedMoneyValue
                        valueMinor={entry.amount_minor}
                        currency={reportingCurrency}
                        scale={reportingScale}
                        maskAmounts={maskAmounts}
                        className="mono-num text-strong"
                      />
                      <span className="field-hint mono-num">{formatDate(entry.contributed_on)}</span>
                      {entry.primary_owner_name && (
                        <span className="field-hint">{entry.primary_owner_name}</span>
                      )}
                      {entry.over_limit && !maskAmounts && (
                        <span
                          className="status-badge status-badge--stale"
                          data-testid={`ctr-entry-over-limit-${entry.id}`}
                        >
                          <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
                            <polygon points="5,1 9,9 1,9" fill="currentColor" />
                          </svg>
                          <span>{t("ctr-entry-over-limit-badge")}</span>
                        </span>
                      )}
                    </div>
                    <div className="btn-row">
                      <LedgerWriteButton
                        type="button"
                        className="btn-sm"
                        onClick={() => startEditEntry(entry)}
                      >
                        {t("lp-prop-edit-btn")}
                      </LedgerWriteButton>
                      <LedgerWriteButton
                        type="button"
                        className="btn-sm btn-danger"
                        disabled={entryBusy}
                        onClick={() => void handleDeleteEntry(entry.id)}
                      >
                        {t("nw-action-delete")}
                      </LedgerWriteButton>
                    </div>
                  </div>
                  {entry.notes && <div className="field-hint">{entry.notes}</div>}
                </article>
              ))
            )}
          </>
        )}
      </div>
    </section>
  );
});
