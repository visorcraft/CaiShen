import { LedgerWriteButton, LedgerWriteForm, LedgerWriteInput } from "./LedgerWriteControls";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type FormEvent,
} from "react";
import { useI18n } from "@/i18n/I18nProvider";
import { formatInteger } from "@/i18n/format";
import type { StaticMessageId } from "@/i18n/keys";
import type { CaiShenClient } from "@/ipc/client";
import type {
  AccountRowDto,
  LoyaltyActivityDto,
  LoyaltyProgramDto,
  LoyaltyProgramKind,
  PersonDto,
  ViewMode,
} from "@/ipc/types";
import { AdditionalOwnersPicker } from "./AdditionalOwnersPicker";
import { CollapsibleFormCard } from "./CollapsibleFormCard";
import { DateInputWithToday } from "./DateInputWithToday";
import { EmptyState } from "./EmptyState";
import { FilterPillBar } from "./FilterPillBar";
import { HideZeroToggleChip } from "./HideZeroToggleChip";
import { MaskedValue, useNoPeekInputMask } from "./MaskedValue";
import { isZeroMinorBalance, parseStrictPointsInteger } from "./formHelpers";
import { useConfirmDialog } from "./ConfirmDialog";
import {
  LoyaltyKpiStrip,
  LoyaltyRedemptionsSummaryBar,
  classifyLoyaltyCategory,
  computeLoyaltyKpis,
  computeLoyaltyRedemptionsSummary,
  formatCentsPerPointValue,
  type LoyaltyCategory,
} from "./LoyaltyKpiStrip";
import { useGlobalPersonFilter, useReportGlobalPersonCounts } from "@/hooks/useGlobalPersonFilter";
import { PersonFilterBar } from "./PersonFilterBar";
import { CollapsibleHeaderSection, ScreenHeader, withScreenChrome } from "./ScreenHeader";
import { StalenessBadge } from "./StalenessBadge";
import { LoyaltyExpiryCountdownPill } from "./LoyaltyExpiryCountdownPill";
import { StatusBanner, type BannerMessage } from "./StatusBanner";
import { TabBar } from "./TabBar";
import { useToast } from "./ToastProvider";
import { LoyaltySpreadsheet, ViewModeToggle } from "./spreadsheet";
import { copyPlainText, useContextMenu, type ContextMenuEntry } from "./ContextMenu";
import { useScreenActions } from "./useScreenActions";

export const LOYALTY_POINTS_I64_MAX = 9223372036854775807n;

export const LOYALTY_QUICK_ADJUST_PRESETS: readonly {
  readonly delta: bigint;
  readonly label: string;
  readonly testIdSuffix: string;
}[] = [
  { delta: 1000n, label: "+1k", testIdSuffix: "plus-1000" },
  { delta: 5000n, label: "+5k", testIdSuffix: "plus-5000" },
  { delta: -1000n, label: "-1k", testIdSuffix: "minus-1000" },
];

/**
 * Computes the adjusted loyalty points balance using exact BigInt arithmetic
 * (zero JS floats).
 *
 * - Blank / null / undefined `currentPoints` defaults to `0n`.
 * - Rejects non-integer, malformed, or zero `deltaPoints`.
 * - Prevents negative resulting balances (`current + delta < 0n`).
 * - Guards against signed 64-bit (`i64::MAX = 9223372036854775807n`) overflow.
 */
export function computeAdjustedPointsBalance(
  currentPoints: string | bigint | null | undefined,
  deltaPoints: string | bigint,
): bigint | null {
  let base: bigint;
  if (currentPoints === null || currentPoints === undefined) {
    base = 0n;
  } else if (typeof currentPoints === "bigint") {
    if (currentPoints < 0n || currentPoints > LOYALTY_POINTS_I64_MAX) {
      return null;
    }
    base = currentPoints;
  } else {
    const parsedCurrent = parseStrictPointsInteger(currentPoints, { allowNegative: false });
    if (parsedCurrent === "INVALID") {
      return null;
    }
    base = parsedCurrent === null ? 0n : BigInt(parsedCurrent);
    if (base < 0n || base > LOYALTY_POINTS_I64_MAX) {
      return null;
    }
  }

  let delta: bigint;
  if (typeof deltaPoints === "bigint") {
    if (
      deltaPoints === 0n ||
      deltaPoints > LOYALTY_POINTS_I64_MAX ||
      deltaPoints < -LOYALTY_POINTS_I64_MAX - 1n
    ) {
      return null;
    }
    delta = deltaPoints;
  } else {
    const parsedDelta = parseStrictPointsInteger(deltaPoints, { allowNegative: true });
    if (parsedDelta === null || parsedDelta === "INVALID") {
      return null;
    }
    delta = BigInt(parsedDelta);
    if (delta === 0n) {
      return null;
    }
  }

  if (delta > 0n) {
    if (base > LOYALTY_POINTS_I64_MAX - delta) {
      return null;
    }
    return base + delta;
  }

  const next = base + delta;
  if (next < 0n) {
    return null;
  }
  return next;
}

const PROGRAM_KINDS: readonly {
  readonly code: LoyaltyProgramKind;
  readonly labelKey: StaticMessageId;
}[] = [
  { code: "card_program", labelKey: "loy-kind-card-program" },
  { code: "airline", labelKey: "loy-kind-airline" },
  { code: "hotel", labelKey: "loy-kind-hotel" },
  { code: "other", labelKey: "loy-kind-other" },
];

const CATEGORY_PILLS: readonly {
  readonly code: LoyaltyCategory;
  readonly labelKey: StaticMessageId;
}[] = [
  { code: "airline", labelKey: "loy-filter-category-airline" },
  { code: "hotel", labelKey: "loy-filter-category-hotel" },
  { code: "bank", labelKey: "loy-filter-category-bank" },
  { code: "other", labelKey: "loy-filter-category-other" },
];

const MANUAL_ACTIVITY_KINDS: readonly {
  readonly code: "earn" | "redeem" | "expire" | "adjust";
  readonly labelKey: StaticMessageId;
}[] = [
  { code: "earn", labelKey: "loy-act-earn" },
  { code: "redeem", labelKey: "loy-act-redeem" },
  { code: "expire", labelKey: "loy-act-expire" },
  { code: "adjust", labelKey: "loy-act-adjust" },
];

function parseIntegerPoints(raw: string): string | null {
  return parseStrictPointsInteger(raw);
}

function formatPoints(value: string | null | undefined, locale: string): string {
  return formatInteger(locale, value);
}

function buildLoyaltyBalanceDrafts(
  programs: readonly LoyaltyProgramDto[],
  prev?: Record<number, string>,
): Record<number, string> {
  const next: Record<number, string> = {};
  for (const p of programs) {
    next[p.id] = prev && p.id in prev ? (prev[p.id] ?? "") : (p.balance ?? "");
  }
  return next;
}

export interface LoyaltyScreenProps {
  client: CaiShenClient;
  programs: LoyaltyProgramDto[];
  activities: LoyaltyActivityDto[];
  people: PersonDto[];
  accounts: AccountRowDto[];
  viewMode?: ViewMode;
  onChangeViewMode?: (next: ViewMode) => void;
  maskAmounts?: boolean;
  enterAdvancesRow?: boolean;
  showZeroBalances?: boolean;
  onToggleShowZeroBalances?: (nextShowZero: boolean) => void;
  confirmBeforeDelete?: boolean;
  today: string;
  lockEpoch?: number;
  reportingCurrency?: string;
  reportingScale?: number;
  onDataUpdated: () => Promise<void>;
  onLockedError: () => void;
}

export const LoyaltyScreen = withScreenChrome(function LoyaltyScreen({
  client,
  programs,
  activities,
  people,
  accounts,
  viewMode = "boxes",
  onChangeViewMode,
  maskAmounts = false,
  enterAdvancesRow = true,
  showZeroBalances = true,
  onToggleShowZeroBalances,
  confirmBeforeDelete = true,
  today,
  lockEpoch = 0,
  reportingCurrency = "USD",
  reportingScale = 2,
  onDataUpdated,
  onLockedError,
}: LoyaltyScreenProps) {
  const { locale, t, formatDate, formatError } = useI18n();
  const compactDeltaFmt = useMemo(
    () =>
      new Intl.NumberFormat(locale, {
        notation: "compact",
        signDisplay: "exceptZero",
      }),
    [locale],
  );
  const { confirm } = useConfirmDialog();
  const { pushToast } = useToast();
  const noPeekInput = useNoPeekInputMask(maskAmounts, lockEpoch);
  const { openContextMenu } = useContextMenu();
  const amountClass = maskAmounts ? "mono-num amount-masked" : "mono-num";
  const activePeople = useMemo(() => people.filter((p) => !p.archived), [people]);
  const globalPersonFilter = useGlobalPersonFilter();
  const [localPersonId, setLocalPersonId] = useState<number | null>(null);
  const selectedPersonId = globalPersonFilter ? globalPersonFilter.selectedPersonId : localPersonId;
  const setSelectedPersonId = globalPersonFilter?.setSelectedPersonId ?? setLocalPersonId;
  const [selectedCategory, setSelectedCategory] = useState<LoyaltyCategory | null>(null);

  const lockEpochRef = useRef(lockEpoch);
  lockEpochRef.current = lockEpoch;
  const maskAmountsRef = useRef(maskAmounts);
  maskAmountsRef.current = maskAmounts;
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
    if (localPersonId !== null && !activePeople.some((p) => p.id === localPersonId)) {
      setLocalPersonId(null);
    }
  }, [activePeople, localPersonId]);

  const basePrograms = useMemo(
    () =>
      showZeroBalances
        ? programs
        : programs.filter((p) => !isZeroMinorBalance(p.balance)),
    [programs, showZeroBalances],
  );
  const hiddenZeroProgramsCount = programs.length - basePrograms.length;
  const programCountsByPerson = useMemo(() => {
    const counts = new Map<number, number>();
    for (const p of basePrograms) {
      for (const ownerId of new Set(p.owner_ids)) {
        counts.set(ownerId, (counts.get(ownerId) ?? 0) + 1);
      }
    }
    return counts;
  }, [basePrograms]);
  const personFilteredPrograms = useMemo(
    () =>
      selectedPersonId === null
        ? basePrograms
        : basePrograms.filter((p) => p.owner_ids.includes(selectedPersonId)),
    [basePrograms, selectedPersonId],
  );
  const categoryCounts = useMemo(() => {
    const counts: Record<LoyaltyCategory, number> = {
      airline: 0,
      hotel: 0,
      bank: 0,
      other: 0,
    };
    for (const p of personFilteredPrograms) {
      counts[classifyLoyaltyCategory(p.kind)] += 1;
    }
    return counts;
  }, [personFilteredPrograms]);
  const displayedPrograms = useMemo(
    () =>
      selectedCategory === null
        ? personFilteredPrograms
        : personFilteredPrograms.filter(
            (p) => classifyLoyaltyCategory(p.kind) === selectedCategory,
          ),
    [personFilteredPrograms, selectedCategory],
  );
  const hasActiveFilters = selectedPersonId !== null || selectedCategory !== null;
  const displayedProgramIds = useMemo(
    () => new Set(displayedPrograms.map((p) => p.id)),
    [displayedPrograms],
  );
  const filteredRedemptions = useMemo(
    () =>
      computeLoyaltyRedemptionsSummary(activities, {
        programIds: hasActiveFilters ? displayedProgramIds : undefined,
        scale: reportingScale,
      }),
    [activities, displayedProgramIds, hasActiveFilters, reportingScale],
  );
  const allRedemptions = useMemo(
    () => computeLoyaltyRedemptionsSummary(activities, { scale: reportingScale }),
    [activities, reportingScale],
  );
  const clearFilters = () => {
    setSelectedPersonId(null);
    setSelectedCategory(null);
  };
  const openCards = useMemo(
    () =>
      accounts.filter(
        (a) => !a.closed_on && (a.kind === "credit_card" || a.kind === "debit_card"),
      ),
    [accounts],
  );

  const [tab, setTab] = useState<"programs" | "transfer" | "activity">("programs");
  const [banner, setBanner] = useState<BannerMessage | null>(null);

  // Inline balance drafts & quick +/- adjustments per program
  const [balanceDrafts, setBalanceDrafts] = useState<Record<number, string>>(() =>
    buildLoyaltyBalanceDrafts(programs),
  );
  const [quickAdjustDrafts, setQuickAdjustDrafts] = useState<Record<number, string>>({});
  const [quickAdjustErrors, setQuickAdjustErrors] = useState<Record<number, string>>({});
  const [busyProgramId, setBusyProgramId] = useState<number | null>(null);
  const busyProgramIdsRef = useRef<Set<number>>(new Set());
  const prevProgramsRef = useRef(programs);

  // Create / edit program form
  const [editingProgId, setEditingProgId] = useState<number | null>(null);
  const [progEditFocusSeq, setProgEditFocusSeq] = useState(0);
  const [editingProgVersion, setEditingProgVersion] = useState(1);
  const [progName, setProgName] = useState("");
  const [progKind, setProgKind] = useState<string>("card_program");
  const [progUnit, setProgUnit] = useState(() => t("loy-unit-default"));
  const [progPrimaryOwnerId, setProgPrimaryOwnerId] = useState<number>(activePeople[0]?.id ?? 0);
  const [progAdditionalOwners, setProgAdditionalOwners] = useState<number[]>([]);
  const [progLinkedCardIds, setProgLinkedCardIds] = useState<number[]>([]);
  const [progExpPolicy, setProgExpPolicy] = useState("");
  const [progNextExpOn, setProgNextExpOn] = useState("");
  const [progNextExpAmt, setProgNextExpAmt] = useState("");
  const [progLoginUrl, setProgLoginUrl] = useState("");
  const [progLoginUser, setProgLoginUser] = useState("");
  const [progNotes, setProgNotes] = useState("");
  const [progBusy, setProgBusy] = useState(false);
  const [userFormExpanded, setUserFormExpanded] = useState<boolean | null>(null);

  // Synchronously reset transient filters, quick-adjust drafts, and form state on lockEpoch change.
  const [seenLockEpoch, setSeenLockEpoch] = useState(lockEpoch);
  if (lockEpoch !== seenLockEpoch) {
    setSeenLockEpoch(lockEpoch);
    busyProgramIdsRef.current.clear();
    setLocalPersonId(null);
    setSelectedCategory(null);
    setBanner(null);
    setBusyProgramId(null);
    setQuickAdjustDrafts({});
    setQuickAdjustErrors({});
    setEditingProgId(null);
    setProgEditFocusSeq(0);
    setEditingProgVersion(1);
    setProgName("");
    setProgKind("card_program");
    setProgUnit(t("loy-unit-default"));
    setProgPrimaryOwnerId(activePeople[0]?.id ?? 0);
    setProgAdditionalOwners([]);
    setProgLinkedCardIds([]);
    setProgExpPolicy("");
    setProgNextExpOn("");
    setProgNextExpAmt("");
    setProgLoginUrl("");
    setProgLoginUser("");
    setProgNotes("");
    setUserFormExpanded(null);
  }

  const isFormExpanded =
    editingProgId !== null
      ? true
      : userFormExpanded !== null
        ? userFormExpanded
        : programs.length === 0;

  // Transfer form
  const [fromProgId, setFromProgId] = useState<number>(programs[0]?.id ?? 0);
  const [toProgId, setToProgId] = useState<number>(programs[1]?.id ?? 0);
  const [transferDate, setTransferDate] = useState(today || "");
  const [fromPoints, setFromPoints] = useState("");
  const [toPoints, setToPoints] = useState("");
  const [toPointsManual, setToPointsManual] = useState(false);
  const [transferNotes, setTransferNotes] = useState("");
  const [transferBusy, setTransferBusy] = useState(false);

  // Single-program activity form
  const [actProgId, setActProgId] = useState<number>(programs[0]?.id ?? 0);
  const [actDate, setActDate] = useState(today || "");
  const [actKind, setActKind] = useState<"earn" | "redeem" | "expire" | "adjust">("earn");
  const [actDelta, setActDelta] = useState("");
  const [actNotes, setActNotes] = useState("");
  const [actBusy, setActBusy] = useState(false);

  useEffect(() => {
    if (activePeople.length > 0 && !activePeople.some((p) => p.id === progPrimaryOwnerId)) {
      setProgPrimaryOwnerId(activePeople[0]!.id);
    }
  }, [activePeople, progPrimaryOwnerId]);

  useEffect(() => {
    if (prevProgramsRef.current === programs) {
      return;
    }
    prevProgramsRef.current = programs;
    setBalanceDrafts((prev) => buildLoyaltyBalanceDrafts(programs, prev));
  }, [programs]);

  useEffect(() => {
    if (programs.length > 0) {
      const validFrom = programs.some((p) => p.id === fromProgId) ? fromProgId : programs[0]!.id;
      if (validFrom !== fromProgId) setFromProgId(validFrom);
      const other = programs.find((p) => p.id !== validFrom);
      if (!programs.some((p) => p.id === toProgId && p.id !== validFrom)) {
        setToProgId(other?.id ?? 0);
      }
      if (!programs.some((p) => p.id === actProgId)) {
        setActProgId(programs[0]!.id);
      }
    }
  }, [programs, fromProgId, toProgId, actProgId]);

  const { handleError, openExternalUrl: handleOpenExternalUrl } = useScreenActions({
    client,
    onLockedError,
    onBanner: setBanner,
    onConflict: onDataUpdated,
  });

  const localizeProgramKind = (kind: string): string => {
    const found = PROGRAM_KINDS.find((k) => k.code === kind);
    return found ? t(found.labelKey) : kind;
  };

  const localizeActivityKind = (kind: string): string => {
    switch (kind) {
      case "earn":
        return t("loy-act-earn");
      case "redeem":
        return t("loy-act-redeem");
      case "transfer_in":
        return t("loy-act-transfer-in");
      case "transfer_out":
        return t("loy-act-transfer-out");
      case "expire":
        return t("loy-act-expire");
      case "adjust":
        return t("loy-act-adjust");
      default:
        return kind;
    }
  };

  const resetProgForm = useCallback(() => {
    setEditingProgId(null);
    setEditingProgVersion(1);
    setProgName("");
    setProgKind("card_program");
    setProgUnit(t("loy-unit-default"));
    setProgPrimaryOwnerId(activePeople[0]?.id ?? 0);
    setProgAdditionalOwners([]);
    setProgLinkedCardIds([]);
    setProgExpPolicy("");
    setProgNextExpOn("");
    setProgNextExpAmt("");
    setProgLoginUrl("");
    setProgLoginUser("");
    setProgNotes("");
  }, [activePeople, t]);

  const handleFormExpandedChange = useCallback(
    (next: boolean) => {
      if (!next && editingProgId !== null) {
        resetProgForm();
      }
      setUserFormExpanded(next);
    },
    [editingProgId, resetProgForm],
  );

  const startEditProg = (p: LoyaltyProgramDto) => {
    setEditingProgId(p.id);
    setProgEditFocusSeq((seq) => seq + 1);
    setEditingProgVersion(p.version);
    setProgName(p.name);
    setProgKind(p.kind);
    setProgUnit(p.unit);
    setProgPrimaryOwnerId(p.owner_ids[0] ?? activePeople[0]?.id ?? 0);
    setProgAdditionalOwners(p.owner_ids.slice(1));
    setProgLinkedCardIds(p.linked_accounts.map((a) => a.account_id));
    setProgExpPolicy(p.expiration_policy ?? "");
    setProgNextExpOn(p.next_expiration_on ?? "");
    setProgNextExpAmt(p.next_expiration_amount ?? "");
    setProgLoginUrl(p.login_url ?? "");
    setProgLoginUser(p.login_username ?? "");
    setProgNotes(p.notes ?? "");
    setUserFormExpanded(true);
  };

  const handleSubmitProg = async (e: FormEvent) => {
    e.preventDefault();
    if (!progName.trim() || !progUnit.trim() || !progPrimaryOwnerId) return;
    const expAmt = parseIntegerPoints(progNextExpAmt);
    if (expAmt === "INVALID") {
      setBanner({ kind: "error", text: formatError("invalid_constraint") });
      return;
    }
    const startEpoch = lockEpochRef.current;
    setProgBusy(true);
    setBanner(null);
    try {
      const payload = {
        name: progName.trim(),
        kind: progKind,
        unit: progUnit.trim(),
        primary_owner_id: progPrimaryOwnerId,
        additional_owner_ids: progAdditionalOwners.filter((id) => id !== progPrimaryOwnerId),
        linked_account_ids: progLinkedCardIds,
        expiration_policy: progExpPolicy.trim() || null,
        next_expiration_on: progNextExpOn.trim() || null,
        next_expiration_amount: expAmt,
        login_url: progLoginUrl.trim() || null,
        login_username: progLoginUser.trim() || null,
        notes: progNotes.trim() || null,
      };
      if (editingProgId !== null) {
        const updated = await client.updateLoyaltyProgram({
          id: editingProgId,
          expected_version: editingProgVersion,
          ...payload,
        });
        if (!mountedRef.current || lockEpochRef.current !== startEpoch) return;
        resetProgForm();
        if (programs.length > 0) {
          setUserFormExpanded(false);
        }
        await onDataUpdated();
        if (!mountedRef.current || lockEpochRef.current !== startEpoch) return;
        pushToast({ kind: "success", text: t("loy-prog-updated", { name: updated.name }) });
      } else {
        const created = await client.createLoyaltyProgram(payload);
        if (!mountedRef.current || lockEpochRef.current !== startEpoch) return;
        resetProgForm();
        if (programs.length === 0) {
          setUserFormExpanded(true);
        }
        await onDataUpdated();
        if (!mountedRef.current || lockEpochRef.current !== startEpoch) return;
        pushToast({ kind: "success", text: t("loy-prog-created", { name: created.name }) });
      }
    } catch (err) {
      if (mountedRef.current && lockEpochRef.current === startEpoch) {
        handleError(err);
      }
    } finally {
      if (mountedRef.current && lockEpochRef.current === startEpoch) {
        setProgBusy(false);
      }
    }
  };

  const handleDeleteProg = async (id: number) => {
    if (deleteBusyRef.current) return;
    const startEpoch = lockEpochRef.current;
    deleteBusyRef.current = true;
    let startedMutation = false;
    try {
      const target = programs.find((p) => p.id === id);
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
      if (!mountedRef.current || lockEpochRef.current !== startEpoch) {
        return;
      }
      startedMutation = true;
      setProgBusy(true);
      setBanner(null);
      await client.deleteLoyaltyProgram(id);
      if (!mountedRef.current || lockEpochRef.current !== startEpoch) return;
      if (editingProgId === id) resetProgForm();
      await onDataUpdated();
      if (!mountedRef.current || lockEpochRef.current !== startEpoch) return;
      pushToast({ kind: "success", text: t("loy-prog-deleted") });
    } catch (err) {
      if (mountedRef.current && lockEpochRef.current === startEpoch) {
        handleError(err);
      }
    } finally {
      if (lockEpochRef.current === startEpoch) {
        deleteBusyRef.current = false;
        if (startedMutation && mountedRef.current) {
          setProgBusy(false);
        }
      }
    }
  };

  const handleSaveBalance = async (prog: LoyaltyProgramDto, clear = false) => {
    if (busyProgramIdsRef.current.has(prog.id) || busyProgramId === prog.id) {
      return;
    }
    const raw = clear ? "" : (balanceDrafts[prog.id] ?? "");
    const parsed = clear ? null : parseIntegerPoints(raw);
    if (parsed === "INVALID") {
      setBanner({ kind: "error", text: formatError("invalid_constraint") });
      return;
    }
    const epochAtStart = lockEpochRef.current;
    busyProgramIdsRef.current.add(prog.id);
    setBusyProgramId(prog.id);
    setBanner(null);
    try {
      const updated = await client.saveLoyaltyBalance({
        program_id: prog.id,
        expected_version: prog.version,
        balance: parsed,
        as_of: today || null,
      });
      if (!mountedRef.current || lockEpochRef.current !== epochAtStart) {
        return;
      }
      setBalanceDrafts((prev) => ({ ...prev, [prog.id]: updated.balance ?? "" }));
      await onDataUpdated();
      if (!mountedRef.current || lockEpochRef.current !== epochAtStart) {
        return;
      }
      pushToast({ kind: "success", text: t("loy-prog-balance-saved", { name: prog.name }) });
    } catch (err) {
      if (mountedRef.current && lockEpochRef.current === epochAtStart) {
        handleError(err);
      }
    } finally {
      if (mountedRef.current && lockEpochRef.current === epochAtStart) {
        busyProgramIdsRef.current.delete(prog.id);
        setBusyProgramId((current) => (current === prog.id ? null : current));
      }
    }
  };

  const handleQuickAdjustPoints = async (prog: LoyaltyProgramDto, delta: bigint) => {
    if (busyProgramIdsRef.current.has(prog.id) || busyProgramId === prog.id) {
      return;
    }
    const nextBalance = computeAdjustedPointsBalance(prog.balance, delta);
    if (nextBalance === null) {
      const msg = delta > 0n ? formatError("overflow") : t("loy-quick-adjust-negative");
      setQuickAdjustErrors((prev) => ({ ...prev, [prog.id]: msg }));
      return;
    }

    const epochAtStart = lockEpochRef.current;
    busyProgramIdsRef.current.add(prog.id);
    setBusyProgramId(prog.id);
    setQuickAdjustErrors((prev) => {
      if (!(prog.id in prev)) return prev;
      const next = { ...prev };
      delete next[prog.id];
      return next;
    });
    setBanner(null);
    try {
      const updated = await client.saveLoyaltyBalance({
        program_id: prog.id,
        expected_version: prog.version,
        balance: nextBalance.toString(),
        as_of: today || null,
      });
      if (!mountedRef.current || lockEpochRef.current !== epochAtStart) {
        return;
      }
      const finalBalance = updated.balance ?? nextBalance.toString();
      setBalanceDrafts((prev) => ({ ...prev, [prog.id]: finalBalance }));
      setQuickAdjustDrafts((prev) => {
        if (!(prog.id in prev) || prev[prog.id] === "") return prev;
        return { ...prev, [prog.id]: "" };
      });
      await onDataUpdated();
      if (!mountedRef.current || lockEpochRef.current !== epochAtStart) {
        return;
      }
      const formattedDelta =
        delta > 0n
          ? `+${formatPoints(delta.toString(), locale)}`
          : formatPoints(delta.toString(), locale);
      const feedbackText = maskAmountsRef.current
        ? t("loy-quick-adjust-saved-masked", { name: prog.name })
        : t("loy-quick-adjust-saved", {
            name: prog.name,
            delta: formattedDelta,
            balance: formatPoints(finalBalance, locale),
            unit: prog.unit,
          });
      pushToast({ kind: "success", text: feedbackText });
      setBanner(null);
    } catch (err) {
      if (mountedRef.current && lockEpochRef.current === epochAtStart) {
        handleError(err);
      }
    } finally {
      if (mountedRef.current && lockEpochRef.current === epochAtStart) {
        busyProgramIdsRef.current.delete(prog.id);
        setBusyProgramId((current) => (current === prog.id ? null : current));
      }
    }
  };

  const handleApplyCustomQuickAdjust = async (prog: LoyaltyProgramDto) => {
    if (busyProgramIdsRef.current.has(prog.id) || busyProgramId === prog.id) {
      return;
    }
    const raw = (quickAdjustDrafts[prog.id] ?? "").trim();
    const parsed = parseStrictPointsInteger(raw, { allowNegative: true });
    if (parsed === null || parsed === "INVALID") {
      setQuickAdjustErrors((prev) => ({ ...prev, [prog.id]: t("loy-quick-adjust-invalid") }));
      return;
    }
    const delta = BigInt(parsed);
    if (delta === 0n) {
      setQuickAdjustErrors((prev) => ({ ...prev, [prog.id]: t("loy-quick-adjust-invalid") }));
      return;
    }
    await handleQuickAdjustPoints(prog, delta);
  };

  const handleTransfer = async (e: FormEvent) => {
    e.preventDefault();
    const fromProg = programs.find((p) => p.id === fromProgId);
    const toProg = programs.find((p) => p.id === toProgId);
    if (!fromProg || !toProg || fromProg.id === toProg.id) return;
    const fp = parseIntegerPoints(fromPoints);
    const tp = parseIntegerPoints(toPoints);
    if (!fp || fp === "INVALID" || !tp || tp === "INVALID") {
      setBanner({ kind: "error", text: formatError("invalid_constraint") });
      return;
    }
    setTransferBusy(true);
    setBanner(null);
    try {
      const res = await client.transferLoyaltyPoints({
        from_program_id: fromProg.id,
        to_program_id: toProg.id,
        activity_on: transferDate.trim() || today,
        from_points: fp,
        to_points: tp,
        expected_from_version: fromProg.version,
        expected_to_version: toProg.version,
        notes: transferNotes.trim() || null,
      });
      setBalanceDrafts((prev) => ({
        ...prev,
        [res.from_program.id]: res.from_program.balance ?? "",
        [res.to_program.id]: res.to_program.balance ?? "",
      }));
      setFromPoints("");
      setToPoints("");
      setToPointsManual(false);
      setTransferNotes("");
      await onDataUpdated();
      setBanner({
        kind: "success",
        text: t("loy-transfer-saved", { from: fromProg.name, to: toProg.name }),
      });
    } catch (err) {
      handleError(err);
    } finally {
      setTransferBusy(false);
    }
  };

  const handleRecordActivity = async (e: FormEvent) => {
    e.preventDefault();
    const prog = programs.find((p) => p.id === actProgId);
    if (!prog) return;
    const parsed = parseIntegerPoints(actDelta);
    if (!parsed || parsed === "INVALID") {
      setBanner({ kind: "error", text: formatError("invalid_constraint") });
      return;
    }
    let delta = BigInt(parsed);
    if ((actKind === "redeem" || actKind === "expire") && delta > 0n) {
      delta = -delta;
    }
    const startEpoch = lockEpochRef.current;
    setActBusy(true);
    setBanner(null);
    try {
      const updated = await client.recordLoyaltyActivity({
        program_id: prog.id,
        expected_version: prog.version,
        activity_on: actDate.trim() || today,
        kind: actKind,
        delta_points: delta.toString(),
        notes: actNotes.trim() || null,
      });
      if (!mountedRef.current || lockEpochRef.current !== startEpoch) return;
      setBalanceDrafts((prev) => ({
        ...prev,
        [updated.id]: updated.balance ?? "",
      }));
      setActDelta("");
      setActNotes("");
      await onDataUpdated();
      if (!mountedRef.current || lockEpochRef.current !== startEpoch) return;
      pushToast({ kind: "success", text: t("loy-activity-saved", { name: prog.name }) });
    } catch (err) {
      if (mountedRef.current && lockEpochRef.current === startEpoch) {
        handleError(err);
      }
    } finally {
      if (mountedRef.current && lockEpochRef.current === startEpoch) {
        setActBusy(false);
      }
    }
  };

  const selectedPersonName = activePeople.find((person) => person.id === selectedPersonId)?.preferred_name;
  const selectedCategoryLabel = CATEGORY_PILLS.find((category) => category.code === selectedCategory)?.labelKey;
  const { totalPoints } = useMemo(() => computeLoyaltyKpis(displayedPrograms, today), [displayedPrograms, today]);

  useReportGlobalPersonCounts(
    tab === "programs" ? basePrograms.length : undefined,
    tab === "programs" ? programCountsByPerson : undefined,
  );

  return (
    <section className="screen-shell screen-shell--fixed" data-testid="loyalty-screen">
      <ScreenHeader
        collapsible
        compactSummary={
          <>
            {selectedPersonName && <span className="tag-badge">{selectedPersonName}</span>}
            {selectedCategoryLabel && <span className="tag-badge">{t(selectedCategoryLabel)}</span>}
            <span className="tag-badge">{t("register-row-count", { count: displayedPrograms.length })}</span>
            <span className="tag-badge screen-header-summary-amount">
              {t("loy-kpi-points")}{" "}
              <MaskedValue
                value={totalPoints === null ? t("balance-unknown-dash") : formatInteger(locale, totalPoints)}
                masked={maskAmounts && totalPoints !== null}
                className="mono-num"
              />
            </span>
          </>
        }
        title={t("loy-title")}
        subtitle={t("loy-subtitle")}
        actions={
          <div className="row-wrap">
            <TabBar
              ariaLabel={t("loy-title")}
              activeTab={tab}
              tabs={[
                {
                  id: "programs" as const,
                  label: t("loy-tab-programs"),
                  count: displayedPrograms.length,
                },
                { id: "transfer" as const, label: t("loy-tab-transfer") },
                { id: "activity" as const, label: t("loy-tab-activity"), count: activities.length },
              ]}
              onSelect={setTab}
            />
            {tab === "programs" && onChangeViewMode && (
              <ViewModeToggle
                mode={viewMode}
                onChange={onChangeViewMode}
                testId="loyalty-view-mode"
              />
            )}
          </div>
        }
      />

      <CollapsibleHeaderSection>
        <div className="field-hint" data-testid="loy-nw-note">
          {t("loy-nw-excluded-note")}
        </div>
      </CollapsibleHeaderSection>

      <StatusBanner banner={banner} onDismiss={() => setBanner(null)} testId="loy-banner" />

      <div className="nw-scroll">
        {tab === "programs" && (
          <>
            <CollapsibleHeaderSection>
              <LoyaltyKpiStrip
                programs={displayedPrograms}
                today={today}
                maskAmounts={maskAmounts}
                redemptions={filteredRedemptions}
                reportingCurrency={reportingCurrency}
                reportingScale={reportingScale}
              />

              {(programs.length > 0 || hasActiveFilters) && (
                <div className="screen-filter-bar" data-testid="loy-filters-bar">
                  {!globalPersonFilter?.hideLocalPersonFilter && activePeople.length > 0 && (
                    <PersonFilterBar
                      people={activePeople}
                      selectedPersonId={selectedPersonId}
                      allLabel={t("loy-filter-person-all")}
                      ariaLabel={t("loy-filter-person-aria")}
                      onSelectPerson={setSelectedPersonId}
                      toggleOffOnReselect
                      testId="loy-person-filter"
                      totalCount={basePrograms.length}
                      countsByPersonId={programCountsByPerson}
                    />
                  )}
                  <FilterPillBar
                    ariaLabel={t("loy-filter-category-aria")}
                    testId="loy-category-filter"
                    value={selectedCategory ?? "__all__"}
                    toggleOffValue="__all__"
                    onChange={(next) =>
                      setSelectedCategory(next === "__all__" ? null : (next as LoyaltyCategory))
                    }
                    options={[
                      {
                        id: "__all__",
                        label: t("loy-filter-category-all"),
                        count: personFilteredPrograms.length,
                        testId: "loy-category-pill-all",
                      },
                      ...CATEGORY_PILLS.map((cat) => ({
                        id: cat.code,
                        label: t(cat.labelKey),
                        count: categoryCounts[cat.code],
                        testId: `loy-category-pill-${cat.code}`,
                        dimWhenZero: true,
                      })),
                    ]}
                    showingCount={hasActiveFilters ? displayedPrograms.length : undefined}
                    totalCount={hasActiveFilters ? basePrograms.length : undefined}
                    hasActiveFilters={hasActiveFilters}
                    onClearFilters={clearFilters}
                    clearLabel={t("loy-filter-clear")}
                  />
                  {onToggleShowZeroBalances && (
                    <HideZeroToggleChip
                      showZeroBalances={showZeroBalances}
                      onToggle={onToggleShowZeroBalances}
                      hiddenZeroCount={hiddenZeroProgramsCount}
                      testId="loyalty-hide-zero-chip"
                    />
                  )}
                </div>
              )}
            </CollapsibleHeaderSection>

            <CollapsibleFormCard
              title={editingProgId !== null ? t("loy-prog-edit-title") : t("loy-prog-add-title")}
              toggleLabel={
                isFormExpanded ? t("loy-prog-form-toggle-hide") : t("loy-prog-form-toggle-add")
              }
              badgeText={editingProgId !== null ? t("collapsible-editing-badge") : undefined}
              expanded={isFormExpanded}
              onExpandedChange={handleFormExpandedChange}
              testId="loy-program-form-card"
              toggleTestId="loy-program-form-toggle"
              lockEpoch={lockEpoch}
              autoFocusFirstInput={true}
              focusRequestKey={editingProgId !== null ? progEditFocusSeq : 0}
            >
              <LedgerWriteForm
                onSubmit={(e) => void handleSubmitProg(e)}
                data-testid="loy-program-form"
              >
                <div className="inv-detail-editor inv-detail-editor--flush">
                <div className="field-group">
                  <label htmlFor="loy-name">{t("loy-prog-name")}</label>
                  <input
                    id="loy-name"
                    type="text"
                    required
                    value={progName}
                    onChange={(e) => setProgName(e.target.value)}
                  />
                </div>
                <div className="field-group">
                  <label htmlFor="loy-kind">{t("loy-prog-kind")}</label>
                  <select
                    id="loy-kind"
                    value={progKind}
                    onChange={(e) => setProgKind(e.target.value)}
                  >
                    {PROGRAM_KINDS.map((k) => (
                      <option key={k.code} value={k.code}>
                        {t(k.labelKey)}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="field-group">
                  <label htmlFor="loy-unit">{t("loy-prog-unit")}</label>
                  <input
                    id="loy-unit"
                    type="text"
                    required
                    value={progUnit}
                    onChange={(e) => setProgUnit(e.target.value)}
                  />
                </div>
                <div className="field-group">
                  <label htmlFor="loy-owner">{t("loy-prog-primary-owner")}</label>
                  <select
                    id="loy-owner"
                    value={progPrimaryOwnerId}
                    onChange={(e) => setProgPrimaryOwnerId(Number(e.target.value))}
                  >
                    {activePeople.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.preferred_name}
                      </option>
                    ))}
                  </select>
                </div>
                <AdditionalOwnersPicker
                  label={t("loy-prog-additional-owners")}
                  people={activePeople}
                  primaryOwnerId={progPrimaryOwnerId}
                  selectedIds={progAdditionalOwners}
                  disabled={progBusy}
                  onToggle={(personId) =>
                    setProgAdditionalOwners((prev) =>
                      prev.includes(personId)
                        ? prev.filter((id) => id !== personId)
                        : [...prev, personId],
                    )
                  }
                />
                {openCards.length > 0 && (
                  <div className="field-group">
                    <span>{t("loy-prog-linked-cards")}</span>
                    <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
                      {openCards.map((c) => (
                        <label key={c.id} className="checkbox-row">
                          <input
                            type="checkbox"
                            checked={progLinkedCardIds.includes(c.id)}
                            onChange={(e) =>
                              setProgLinkedCardIds((prev) =>
                                e.target.checked
                                  ? [...new Set([...prev, c.id])]
                                  : prev.filter((id) => id !== c.id),
                              )
                            }
                          />
                          <span>{c.name}</span>
                        </label>
                      ))}
                    </div>
                  </div>
                )}
                <div className="field-group">
                  <label htmlFor="loy-exp-pol">{t("loy-prog-exp-policy")}</label>
                  <input
                    id="loy-exp-pol"
                    type="text"
                    value={progExpPolicy}
                    onChange={(e) => setProgExpPolicy(e.target.value)}
                  />
                </div>
                <div className="field-group">
                  <label htmlFor="loy-next-exp-on">{t("loy-prog-next-exp-on")}</label>
                  <DateInputWithToday
                    id="loy-next-exp-on"
                    today={today}
                    disabled={progBusy}
                    value={progNextExpOn}
                    onChange={setProgNextExpOn}
                  />
                </div>
                <div className="field-group">
                  <label htmlFor="loy-next-exp-amt">{t("loy-prog-next-exp-amt")}</label>
                  <input
                    id="loy-next-exp-amt"
                    type="text"
                    value={progNextExpAmt}
                    onChange={(e) => setProgNextExpAmt(e.target.value)}
                  />
                </div>
                <div className="field-group">
                  <label htmlFor="loy-login-url">{t("dialog-account-login-url")}</label>
                  <input
                    id="loy-login-url"
                    type="url"
                    placeholder="https://..."
                    value={progLoginUrl}
                    onChange={(e) => setProgLoginUrl(e.target.value)}
                  />
                </div>
                <div className="field-group">
                  <label htmlFor="loy-login-user">{t("dialog-account-login-username")}</label>
                  <input
                    id="loy-login-user"
                    type="text"
                    value={progLoginUser}
                    onChange={(e) => setProgLoginUser(e.target.value)}
                  />
                </div>
                <div className="field-group">
                  <label htmlFor="loy-notes">{t("col-notes")}</label>
                  <input
                    id="loy-notes"
                    type="text"
                    value={progNotes}
                    onChange={(e) => setProgNotes(e.target.value)}
                  />
                </div>
                <div className="btn-row">
                  {editingProgId !== null && (
                    <button
                      type="button"
                      className="btn-subtle"
                      disabled={progBusy}
                      onClick={() => {
                        resetProgForm();
                        if (programs.length > 0) {
                          setUserFormExpanded(false);
                        }
                      }}
                    >
                      {t("dialog-cancel")}
                    </button>
                  )}
                  <button type="submit" className="btn-primary" disabled={progBusy} aria-busy={progBusy || undefined}>
                    {t("dialog-save")}
                  </button>
                </div>
              </div>
              </LedgerWriteForm>
            </CollapsibleFormCard>

            {viewMode === "spreadsheet" ? (
              <div data-testid="loyalty-spreadsheet-wrap">
                <LoyaltySpreadsheet
                  client={client}
                  rows={displayedPrograms}
                  today={today}
                  maskAmounts={maskAmounts}
                  lockEpoch={lockEpoch}
                  enterAdvancesRow={enterAdvancesRow}
                  showZeroBalances={showZeroBalances}
                  emptyMessage={
                    programs.length === 0 ? t("loy-programs-empty")
                      : hasActiveFilters ? t("loy-filter-empty") : undefined
                  }
                  emptyAction={
                    basePrograms.length > 0 && hasActiveFilters ? (
                      <button
                        type="button"
                        className="btn-sm"
                        data-testid="loy-clear-filters-btn"
                        onClick={clearFilters}
                      >
                        {t("loy-filter-clear")}
                      </button>
                    ) : undefined
                  }
                  onDataUpdated={onDataUpdated}
                  onLockedError={onLockedError}
                  onBanner={setBanner}
                  onEditProgram={startEditProg}
                  onDeleteProgram={handleDeleteProg}
                />
              </div>
            ) : displayedPrograms.length === 0 ? (
              basePrograms.length > 0 && hasActiveFilters ? (
                <EmptyState
                  compact
                  variant="filtered"
                  testId="loy-filtered-empty"
                  message={t("loy-filter-empty")}
                  actionLabel={t("loy-filter-clear")}
                  onAction={clearFilters}
                  actionTestId="loy-clear-filters-btn"
                />
              ) : (
                <EmptyState message={t("loy-programs-empty")} />
              )
            ) : (
              displayedPrograms.map((prog) => {
                const accent = prog.is_joint
                  ? "var(--color-joint-accent)"
                  : (prog.owners[0]?.color ?? "var(--color-joint-accent)");
                const cardStyle = { "--row-owner-accent": accent } as CSSProperties;
                const busy = busyProgramId === prog.id;

                return (
                  <article
                    key={prog.id}
                    className="inv-card"
                    style={cardStyle}
                    data-testid={`loy-prog-row-${prog.id}`}
                    data-search-record={`loyalty_program:${prog.id}`}
                    onContextMenu={(e) => {
                      const entries: ContextMenuEntry[] = [
                        {
                          id: "edit",
                          requiresWrite: true,
                          label: t("ctx-edit"),
                          onSelect: () => startEditProg(prog),
                        },
                      ];
                      if (prog.login_url) {
                        const url = prog.login_url;
                        entries.push({
                          id: "open-login",
                          label: t("ctx-open-login"),
                          onSelect: () => handleOpenExternalUrl(url),
                        });
                      }
                      entries.push({
                        id: "copy",
                        label: t("ctx-copy"),
                        onSelect: () => {
                          if (maskAmounts) {
                            void copyPlainText(prog.name);
                            return;
                          }
                          const bal = prog.balance
                            ? `${formatInteger(locale, prog.balance)} ${prog.unit}`
                            : t("balance-unknown-dash");
                          void copyPlainText(`${prog.name}: ${bal}`);
                        },
                      });
                      entries.push({ id: "div-del", kind: "divider" });
                      entries.push({
                        id: "delete",
                        requiresWrite: true,
                        label: t("ctx-delete"),
                        danger: true,
                        disabled: busy,
                        onSelect: () => handleDeleteProg(prog.id),
                      });
                      openContextMenu(e, entries);
                    }}
                  >
                    <div className="inv-card-header">
                      <div className="row-wrap">
                        <span className="owner-dot" style={{ background: accent }} aria-hidden="true" />
                        <strong>{prog.name}</strong>
                        <span className="tag-badge">{localizeProgramKind(prog.kind)}</span>
                        <span className="tag-badge">{prog.unit}</span>
                        {prog.is_joint && (
                          <span className="tag-badge tag-badge--joint">{t("badge-joint")}</span>
                        )}
                        <span className="field-hint">
                          {prog.owners.map((o) => o.preferred_name).join(", ")}
                        </span>
                        <StalenessBadge staleness={prog.staleness} />
                        <LoyaltyExpiryCountdownPill
                          expiresOn={prog.next_expiration_on}
                          today={today}
                          testId={`loy-expiry-pill-${prog.id}`}
                        />
                      </div>
                      <div className="btn-row">
                        {prog.login_url && (
                          <button
                            type="button"
                            className="btn-sm"
                            onClick={() => void handleOpenExternalUrl(prog.login_url!)}
                          >
                            {t("register-open-login")}
                          </button>
                        )}
                        <LedgerWriteButton
                          type="button"
                          className="btn-sm"
                          onClick={() => startEditProg(prog)}
                        >
                          {t("lp-prop-edit-btn")}
                        </LedgerWriteButton>
                        <LedgerWriteButton
                          type="button"
                          className="btn-sm btn-danger"
                          disabled={progBusy}
                          onClick={() => void handleDeleteProg(prog.id)}
                        >
                          {t("nw-action-delete")}
                        </LedgerWriteButton>
                      </div>
                    </div>

                    <div className="inv-amounts-row">
                      <div>
                        <div className="metric-label">{t("loy-prog-balance-label")}</div>
                        {prog.balance != null ? (
                          <MaskedValue
                            as="div"
                            value={`${formatPoints(prog.balance, locale)} ${prog.unit}`}
                            masked={maskAmounts}
                            className="mono-num text-strong"
                            testId={`loy-prog-balance-${prog.id}`}
                          />
                        ) : (
                          <div
                            className="mono-num text-strong"
                            data-testid={`loy-prog-balance-${prog.id}`}
                          >
                            {t("loy-prog-balance-unknown")}
                          </div>
                        )}
                      </div>
                      {prog.linked_accounts.length > 0 && (
                        <div>
                          <div className="metric-label">{t("loy-prog-linked-cards")}</div>
                          <div data-testid={`loy-prog-cards-${prog.id}`}>
                            {prog.linked_accounts.map((a) => a.account_name).join(", ")}
                          </div>
                        </div>
                      )}
                      {(prog.expiration_policy || prog.next_expiration_on) && (
                        <div>
                          <div className="metric-label">{t("loy-prog-exp-policy")}</div>
                          <div>
                            {prog.expiration_policy && <span>{prog.expiration_policy} </span>}
                            {prog.next_expiration_on && (
                              <span className="mono-num">
                                ({formatDate(prog.next_expiration_on)}
                                {prog.next_expiration_amount ? (
                                  <>
                                    {" · "}
                                    <MaskedValue
                                      value={`${formatPoints(prog.next_expiration_amount, locale)} ${prog.unit}`}
                                      masked={maskAmounts}
                                      className="mono-num"
                                    />
                                  </>
                                ) : null}
                                )
                              </span>
                            )}
                          </div>
                          <div className="field-hint">{t("loy-prog-exp-no-agenda-note")}</div>
                        </div>
                      )}
                    </div>

                    <div className="inv-detail-editor">
                      <div className="field-group">
                        <label htmlFor={`loy-bal-in-${prog.id}`}>
                          {t("loy-prog-balance-label")} ({prog.unit})
                        </label>
                        <LedgerWriteInput
                          id={`loy-bal-in-${prog.id}`}
                          type="text"
                          inputMode="numeric"
                          className={amountClass}
                          placeholder={noPeekInput.isHidden(`loy-bal-${prog.id}`) ? "••••" : undefined}
                          value={
                            noPeekInput.isHidden(`loy-bal-${prog.id}`)
                              ? ""
                              : (balanceDrafts[prog.id] ?? "")
                          }
                          onChange={(e) => {
                            noPeekInput.markEdited(`loy-bal-${prog.id}`);
                            setBalanceDrafts((prev) => ({ ...prev, [prog.id]: e.target.value }));
                          }}
                        />
                      </div>
                      <LedgerWriteButton
                        type="button"
                        className="btn-primary"
                        disabled={busy}
                        onClick={() => void handleSaveBalance(prog, false)}
                      >
                        {t("loy-prog-balance-save")}
                      </LedgerWriteButton>
                      <LedgerWriteButton
                        type="button"
                        className="btn-subtle"
                        disabled={busy}
                        onClick={() => void handleSaveBalance(prog, true)}
                      >
                        {t("loy-prog-balance-clear")}
                      </LedgerWriteButton>
                    </div>

                    <div
                      className="loy-quick-adjust-row"
                      role="group"
                      aria-label={t("loy-quick-adjust-aria", { name: prog.name })}
                      data-testid={`loy-quick-adjust-${prog.id}`}
                    >
                      <div className="loy-quick-adjust-presets">
                        {LOYALTY_QUICK_ADJUST_PRESETS.map((preset) => {
                          const canApply =
                            computeAdjustedPointsBalance(prog.balance, preset.delta) !== null;
                          const signedDeltaText =
                            preset.delta > 0n
                              ? `+${formatPoints(preset.delta.toString(), locale)}`
                              : formatPoints(preset.delta.toString(), locale);
                          const localizedChipLabel = compactDeltaFmt.format(Number(preset.delta));
                          return (
                            <LedgerWriteButton
                              key={preset.testIdSuffix}
                              type="button"
                              className="btn-sm mono-num"
                              disabled={busy || !canApply}
                              aria-label={t("loy-quick-adjust-preset-aria", {
                                name: prog.name,
                                delta: signedDeltaText,
                                unit: prog.unit,
                              })}
                              data-testid={`loy-quick-adjust-preset-${prog.id}-${preset.testIdSuffix}`}
                              onClick={() => void handleQuickAdjustPoints(prog, preset.delta)}
                            >
                              {localizedChipLabel}
                            </LedgerWriteButton>
                          );
                        })}
                      </div>
                      <div className="loy-quick-adjust-custom">
                        <LedgerWriteInput
                          type="text"
                          className="mono-num loy-quick-adjust-input"
                          aria-label={t("loy-quick-adjust-input-aria", {
                            name: prog.name,
                            unit: prog.unit,
                          })}
                          placeholder={t("loy-quick-adjust-placeholder")}
                          data-testid={`loy-quick-adjust-input-${prog.id}`}
                          value={quickAdjustDrafts[prog.id] ?? ""}
                          disabled={busy}
                          onChange={(e) => {
                            const nextVal = e.target.value;
                            setQuickAdjustDrafts((prev) => ({ ...prev, [prog.id]: nextVal }));
                            setQuickAdjustErrors((prev) => {
                              if (!(prog.id in prev)) return prev;
                              const next = { ...prev };
                              delete next[prog.id];
                              return next;
                            });
                          }}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") {
                              e.preventDefault();
                              void handleApplyCustomQuickAdjust(prog);
                            } else if (e.key === "Escape") {
                              e.preventDefault();
                              setQuickAdjustDrafts((prev) => ({ ...prev, [prog.id]: "" }));
                              setQuickAdjustErrors((prev) => {
                                if (!(prog.id in prev)) return prev;
                                const next = { ...prev };
                                delete next[prog.id];
                                return next;
                              });
                            }
                          }}
                        />
                        <LedgerWriteButton
                          type="button"
                          className="btn-sm"
                          disabled={busy || !(quickAdjustDrafts[prog.id] ?? "").trim()}
                          data-testid={`loy-quick-adjust-apply-${prog.id}`}
                          onClick={() => void handleApplyCustomQuickAdjust(prog)}
                        >
                          {t("loy-quick-adjust-apply")}
                        </LedgerWriteButton>
                      </div>
                      {quickAdjustErrors[prog.id] && (
                        <span
                          className="loy-quick-adjust-error"
                          role="alert"
                          data-testid={`loy-quick-adjust-error-${prog.id}`}
                        >
                          {quickAdjustErrors[prog.id]}
                        </span>
                      )}
                    </div>
                  </article>
                );
              })
            )}
          </>
        )}

        {tab === "transfer" && (
          <div className="nw-chart-card" data-testid="loy-transfer-panel">
            <strong>{t("loy-transfer-title")}</strong>
            {programs.length < 2 ? (
              <span className="field-hint">{t("loy-transfer-need-two")}</span>
            ) : (
              <LedgerWriteForm
                className="inv-detail-editor inv-detail-editor--flush"
                onSubmit={(e) => void handleTransfer(e)}
                data-testid="loy-transfer-form"
              >
                <div className="field-group">
                  <label htmlFor="loy-tr-from">{t("loy-transfer-from")}</label>
                  <select
                    id="loy-tr-from"
                    value={fromProgId}
                    onChange={(e) => {
                      const nextFrom = Number(e.target.value);
                      setFromProgId(nextFrom);
                      if (toProgId === nextFrom) {
                        const fallback = programs.find((p) => p.id !== nextFrom);
                        setToProgId(fallback?.id ?? 0);
                      }
                    }}
                  >
                    {programs.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} ({p.unit})
                      </option>
                    ))}
                  </select>
                </div>
                <div className="field-group">
                  <label htmlFor="loy-tr-to">{t("loy-transfer-to")}</label>
                  <select
                    id="loy-tr-to"
                    value={toProgId}
                    onChange={(e) => setToProgId(Number(e.target.value))}
                  >
                    {programs
                      .filter((p) => p.id !== fromProgId)
                      .map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name} ({p.unit})
                        </option>
                      ))}
                  </select>
                </div>
                <div className="field-group">
                  <label htmlFor="loy-tr-date">{t("loy-transfer-date")}</label>
                  <DateInputWithToday
                    id="loy-tr-date"
                    required
                    today={today}
                    disabled={transferBusy}
                    value={transferDate}
                    onChange={setTransferDate}
                  />
                </div>
                <div className="field-group">
                  <label htmlFor="loy-tr-from-pts">{t("loy-transfer-from-points")}</label>
                  <input
                    id="loy-tr-from-pts"
                    type="text"
                    required
                    value={fromPoints}
                    onChange={(e) => {
                      setFromPoints(e.target.value);
                      if (!toPointsManual) {
                        setToPoints(e.target.value);
                      }
                    }}
                  />
                </div>
                <div className="field-group">
                  <label htmlFor="loy-tr-to-pts">{t("loy-transfer-to-points")}</label>
                  <input
                    id="loy-tr-to-pts"
                    type="text"
                    required
                    value={toPoints}
                    onChange={(e) => {
                      setToPointsManual(true);
                      setToPoints(e.target.value);
                    }}
                  />
                </div>
                <div className="field-group">
                  <label htmlFor="loy-tr-notes">{t("col-notes")}</label>
                  <input
                    id="loy-tr-notes"
                    type="text"
                    value={transferNotes}
                    onChange={(e) => setTransferNotes(e.target.value)}
                  />
                </div>
                <button type="submit" className="btn-primary" disabled={transferBusy}>
                  {t("loy-transfer-submit")}
                </button>
              </LedgerWriteForm>
            )}
          </div>
        )}

        {tab === "activity" && (
          <>
            {programs.length > 0 && (
              <LedgerWriteForm
                className="nw-chart-card"
                onSubmit={(e) => void handleRecordActivity(e)}
                data-testid="loy-activity-form"
              >
                <strong>{t("loy-activity-title")}</strong>
                <div className="inv-detail-editor inv-detail-editor--flush">
                  <div className="field-group">
                    <label htmlFor="loy-act-prog">{t("loy-activity-program")}</label>
                    <select
                      id="loy-act-prog"
                      value={actProgId}
                      onChange={(e) => setActProgId(Number(e.target.value))}
                    >
                      {programs.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="field-group">
                    <label htmlFor="loy-act-date">{t("loy-activity-date")}</label>
                    <DateInputWithToday
                      id="loy-act-date"
                      required
                      today={today}
                      disabled={actBusy}
                      value={actDate}
                      onChange={setActDate}
                    />
                  </div>
                  <div className="field-group">
                    <label htmlFor="loy-act-kind">{t("loy-activity-kind")}</label>
                    <select
                      id="loy-act-kind"
                      value={actKind}
                      onChange={(e) =>
                        setActKind(e.target.value as "earn" | "redeem" | "expire" | "adjust")
                      }
                    >
                      {MANUAL_ACTIVITY_KINDS.map((k) => (
                        <option key={k.code} value={k.code}>
                          {t(k.labelKey)}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="field-group">
                    <label htmlFor="loy-act-delta">{t("loy-activity-delta")}</label>
                    <input
                      id="loy-act-delta"
                      type="text"
                      required
                      value={actDelta}
                      onChange={(e) => setActDelta(e.target.value)}
                    />
                  </div>
                  <div className="field-group">
                    <label htmlFor="loy-act-notes">{t("col-notes")}</label>
                    <input
                      id="loy-act-notes"
                      type="text"
                      value={actNotes}
                      onChange={(e) => setActNotes(e.target.value)}
                    />
                  </div>
                  <button type="submit" className="btn-primary" disabled={actBusy}>
                    {t("loy-activity-submit")}
                  </button>
                </div>
              </LedgerWriteForm>
            )}

            {allRedemptions.redemptionCount > 0 && (
              <LoyaltyRedemptionsSummaryBar
                summary={allRedemptions}
                reportingCurrency={reportingCurrency}
                reportingScale={reportingScale}
                maskAmounts={maskAmounts}
              />
            )}

            {activities.length === 0 ? (
              <EmptyState message={t("loy-activity-empty")} />
            ) : (
              <div className="nw-snapshot-list" data-testid="loy-activity-list">
                {activities.map((a) => {
                  const redemptionMetric = allRedemptions.byActivityId.get(a.id);
                  return (
                    <div
                      key={a.id}
                      className="nw-snapshot-row"
                      data-testid={`loy-activity-row-${a.id}`}
                      onContextMenu={(e) =>
                        openContextMenu(e, [
                          {
                            id: "copy",
                            label: t("ctx-copy"),
                            onSelect: () => {
                              void copyPlainText(
                                maskAmounts
                                  ? `${formatDate(a.activity_on)} - ${a.program_name} (${localizeActivityKind(a.kind)})`
                                  : `${formatDate(a.activity_on)} - ${a.program_name} (${localizeActivityKind(a.kind)}): ${formatPoints(a.delta_points, locale)}`,
                              );
                            },
                          },
                        ])
                      }
                    >
                      <div className="row-wrap">
                        <strong className="mono-num">{formatDate(a.activity_on)}</strong>
                        <strong>{a.program_name}</strong>
                        <span className="tag-badge">{localizeActivityKind(a.kind)}</span>
                        <MaskedValue
                          value={formatPoints(a.delta_points, locale)}
                          masked={maskAmounts}
                          className="mono-num text-strong"
                        />
                        {redemptionMetric && redemptionMetric.cppHundredths !== null && (
                          <MaskedValue
                            value={t("loy-cpp-value", {
                              cpp: formatCentsPerPointValue(
                                redemptionMetric.cppHundredths,
                                locale,
                              ),
                            })}
                            masked={maskAmounts}
                            className="loy-cpp-pill mono-num"
                            testId={`loy-sale-cpp-${a.id}`}
                          />
                        )}
                        {a.counterparty_program_name && (
                          <span className="field-hint">↔ {a.counterparty_program_name}</span>
                        )}
                        {a.notes && <span className="field-hint">{a.notes}</span>}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </>
        )}
      </div>
    </section>
  );
});
