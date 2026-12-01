import { LedgerWriteButton, LedgerWriteForm, LedgerWriteInput } from "./LedgerWriteControls";
import { memo, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { useI18n } from "@/i18n/I18nProvider";
import {
  civilDaysBetween,
  defaultCurrencyScale,
  formatInteger,
  minorUnitsToEditableString,
  parseBalanceExpressionToMinor,
  parseStrictBigInt,
} from "@/i18n/format";
import type { StaticMessageId } from "@/i18n/keys";
import type { CaiShenClient } from "@/ipc/client";
import type {
  AccountRowDto,
  NewSignupBonusRequirementInput,
  SignupBonusOfferStatus,
  SignupBonusRequirementKind,
  SignupBonusRequirementViewDto,
  SignupBonusRewardKind,
  SignupBonusViewDto,
  UpdateSignupBonusPatch,
} from "@/ipc/types";
import { StatusBanner, type BannerMessage } from "./StatusBanner";
import { DateInputWithToday } from "./DateInputWithToday";
import { EmptyState } from "./EmptyState";
import { MaskedValue, useNoPeekInputMask } from "./MaskedValue";
import { useToast } from "./ToastProvider";
import { useConfirmDialog } from "./ConfirmDialog";
import {
  parseOptionalInt,
  parseOptionalMoneyMinor,
  parseStrictPointsInteger,
} from "./formHelpers";
import { useDialogA11y } from "./useDialogA11y";
import { useScreenActions } from "./useScreenActions";

const OFFER_STATUSES: readonly {
  readonly code: SignupBonusOfferStatus;
  readonly labelKey: StaticMessageId;
}[] = [
  { code: "active", labelKey: "sub-status-active" },
  { code: "met", labelKey: "sub-status-met" },
  { code: "posted", labelKey: "sub-status-posted" },
  { code: "expired", labelKey: "sub-status-expired" },
  { code: "cancelled", labelKey: "sub-status-cancelled" },
];

const REWARD_KINDS: readonly {
  readonly code: SignupBonusRewardKind;
  readonly labelKey: StaticMessageId;
}[] = [
  { code: "cash", labelKey: "sub-reward-kind-cash" },
  { code: "points", labelKey: "sub-reward-kind-points" },
  { code: "other", labelKey: "sub-reward-kind-other" },
];

const REQUIREMENT_KINDS: readonly {
  readonly code: SignupBonusRequirementKind;
  readonly labelKey: StaticMessageId;
}[] = [
  { code: "spend", labelKey: "sub-req-kind-spend" },
  { code: "debit_transactions", labelKey: "sub-req-kind-debit-transactions" },
  { code: "direct_deposit", labelKey: "sub-req-kind-direct-deposit" },
  { code: "deposit_amount", labelKey: "sub-req-kind-deposit-amount" },
  { code: "hold_balance", labelKey: "sub-req-kind-hold-balance" },
  { code: "bill_pay", labelKey: "sub-req-kind-bill-pay" },
  { code: "trades", labelKey: "sub-req-kind-trades" },
  { code: "custom", labelKey: "sub-req-kind-custom" },
];

function statusBadgeClass(status: string): string {
  switch (status) {
    case "met":
    case "posted":
      return "status-badge status-badge--fresh";
    case "active":
      return "status-badge status-badge--aging";
    case "expired":
      return "status-badge status-badge--stale";
    default:
      return "status-badge status-badge--unknown";
  }
}

interface RequirementDraft {
  id: number | null;
  kind: SignupBonusRequirementKind | string;
  label: string;
  target_amount: string;
  target_count: string;
  unit_label: string;
  window_days: string;
  original_window_days: string;
  deadline_on: string;
  completed: boolean;
  notes: string;
}

interface BonusModalDraft {
  editingId: number | null;
  editingVersion: number;
  originalReqIds: number[];
  title: string;
  status: SignupBonusOfferStatus | string;
  started_on: string;
  window_days: string;
  deadline_on: string;
  reward_kind: SignupBonusRewardKind | string;
  reward_cash: string;
  reward_points: string;
  reward_unit: string;
  reward_text: string;
  notes: string;
  requirements: RequirementDraft[];
}

function makeEmptyReq(kind: SignupBonusRequirementKind = "spend"): RequirementDraft {
  return {
    id: null,
    kind,
    label: "",
    target_amount: "",
    target_count: "",
    unit_label: "",
    window_days: "",
    original_window_days: "",
    deadline_on: "",
    completed: false,
    notes: "",
  };
}

function makeDefaultModalDraft(account: AccountRowDto, today: string): BonusModalDraft {
  const isCard = account.kind === "credit_card" || account.kind === "debit_card";
  const isBank =
    account.kind === "checking" || account.kind === "savings" || account.kind === "cash";
  return {
    editingId: null,
    editingVersion: 1,
    originalReqIds: [],
    title: "",
    status: "active",
    started_on: today || "2026-01-01",
    window_days: "90",
    deadline_on: "",
    reward_kind: isCard ? "points" : "cash",
    reward_cash: isCard ? "" : "500",
    reward_points: isCard ? "75000" : "",
    reward_unit: isCard ? "points" : "",
    reward_text: "",
    notes: "",
    requirements: [
      isCard
        ? {
            id: null,
            kind: "spend",
            label: "",
            target_amount: "4000",
            target_count: "",
            unit_label: "",
            window_days: "90",
            original_window_days: "90",
            deadline_on: "",
            completed: false,
            notes: "",
          }
        : isBank
          ? {
              id: null,
              kind: "direct_deposit",
              label: "",
              target_amount: "5000",
              target_count: "",
              unit_label: "",
              window_days: "90",
              original_window_days: "90",
              deadline_on: "",
              completed: false,
              notes: "",
            }
          : {
              id: null,
              kind: "deposit_amount",
              label: "",
              target_amount: "10000",
              target_count: "",
              unit_label: "",
              window_days: "60",
              original_window_days: "60",
              deadline_on: "",
              completed: false,
              notes: "",
            },
    ],
  };
}

function bonusToModalDraft(bonus: SignupBonusViewDto, scale: number): BonusModalDraft {
  return {
    editingId: bonus.id,
    editingVersion: bonus.version,
    originalReqIds: bonus.requirements.map((r) => r.id),
    title: bonus.title,
    status: bonus.status,
    started_on: bonus.started_on,
    window_days: bonus.window_days != null ? String(bonus.window_days) : "",
    deadline_on: bonus.deadline_on ?? "",
    reward_kind: bonus.reward_kind,
    reward_cash: minorUnitsToEditableString(bonus.reward_cash_minor, scale),
    reward_points: bonus.reward_points ?? "",
    reward_unit: bonus.reward_unit ?? "",
    reward_text: bonus.reward_text ?? "",
    notes: bonus.notes ?? "",
    requirements: bonus.requirements.map((r) => {
      const winStr = r.window_days != null ? String(r.window_days) : "";
      return {
        id: r.id,
        kind: r.kind,
        label: r.label ?? "",
        target_amount: minorUnitsToEditableString(r.target_amount_minor, scale),
        target_count: r.target_count != null ? String(r.target_count) : "",
        unit_label: r.unit_label ?? "",
        window_days: winStr,
        original_window_days: winStr,
        deadline_on: r.deadline_on ?? "",
        completed: r.completed,
        notes: r.notes ?? "",
      };
    }),
  };
}

export type SubProgressTone = "fresh" | "info" | "aging" | "stale";

export type SignupBonusFilterMode = "all" | "active" | "completed";

export function isSignupBonusActive(status: string): boolean {
  return status === "active" || status === "in_progress";
}

export const I64_MAX_MINOR = 9223372036854775807n;

export const QUICK_SPEND_MAJOR_PRESETS = [50n, 100n, 500n] as const;

/**
 * Converts a major-unit quick-spend preset (e.g. 50n, 100n, 500n) into exact
 * minor units for the given currency scale using BigInt exponentiation only.
 */
export function majorPresetToMinor(majorUnits: bigint, scale: number): bigint {
  const safeScale = Number.isInteger(scale) && scale >= 0 && scale <= 18 ? scale : 2;
  return majorUnits * 10n ** BigInt(safeScale);
}

/**
 * Adds a strictly positive `deltaMinor` onto `currentSpendMinor` (defaulting
 * null/undefined/blank to `0n`) using exact BigInt math, guarding against
 * invalid inputs, non-positive deltas, and signed 64-bit (`i64::MAX`) overflow.
 *
 * Returns `null` when the delta is non-positive, the base is invalid/negative,
 * or the sum would exceed `9223372036854775807n`.
 */
export function computeAddedSpendMinor(
  currentSpendMinor: string | null | undefined,
  deltaMinor: bigint,
): bigint | null {
  if (deltaMinor <= 0n || deltaMinor > I64_MAX_MINOR) {
    return null;
  }
  const base =
    currentSpendMinor == null || currentSpendMinor.trim() === ""
      ? 0n
      : parseStrictBigInt(currentSpendMinor);
  if (base === null || base < 0n || base > I64_MAX_MINOR) {
    return null;
  }
  if (base > I64_MAX_MINOR - deltaMinor) {
    return null;
  }
  return base + deltaMinor;
}

export interface SubSpendMetrics {
  targetMinor: bigint;
  currentMinor: bigint;
  remainingMinor: bigint;
  progressBps: bigint;
  progressPct: number;
  progressLabel: string;
  currency: string;
  deadlineOn: string | null;
  daysRemaining: number | null;
  requiredDailyMinor: bigint | null;
  requiredWeeklyMinor: bigint | null;
  isActive: boolean;
  isComplete: boolean;
  tone: SubProgressTone;
}

/**
 * Formats basis points (0n..=10000n) into an exact percentage label using BigInt
 * arithmetic only (e.g. 6250n -> "62.5%", 10000n -> "100%", 0n -> "0%").
 */
function formatProgressBpsLabel(progressBps: bigint): string {
  const tenths = (progressBps + 5n) / 10n;
  const clamped = tenths < 0n ? 0n : tenths > 1000n ? 1000n : tenths;
  const whole = clamped / 10n;
  const frac = clamped % 10n;
  return frac === 0n ? `${whole}%` : `${whole}.${frac}%`;
}

/**
 * Computes exact-BigInt spend progress, remaining spend, strict UTC deadline countdown,
 * and ceiling daily/weekly spend pace for a sign-up bonus.
 *
 * Uses `bonus.requirements` monetary targets (`target_amount_minor > 0`), preferring
 * `kind === "spend"` requirements when present, and returns `null` when no monetary
 * target exists.
 *
 * Required pace uses exact ceiling BigInt division so the user never falls short:
 * - `requiredDailyMinor = ceil(remainingMinor / daysRemaining)`
 * - `requiredWeeklyMinor = min(remainingMinor, ceil(remainingMinor * 7 / daysRemaining))`
 */
export function computeSubMetrics(
  bonus: SignupBonusViewDto,
  todayIso: string,
): SubSpendMetrics | null {
  const monetaryReqs: Array<{ req: SignupBonusRequirementViewDto; target: bigint }> = [];
  for (const req of bonus.requirements) {
    if (req.target_amount_minor == null) continue;
    const target = parseStrictBigInt(req.target_amount_minor);
    if (target !== null && target > 0n) {
      monetaryReqs.push({ req, target });
    }
  }
  if (monetaryReqs.length === 0) {
    return null;
  }

  const spendReqs = monetaryReqs.filter((item) => item.req.kind === "spend");
  const candidateReqs = spendReqs.length > 0 ? spendReqs : monetaryReqs;
  const primaryReq = candidateReqs[0]!.req;
  const currency = primaryReq.currency_code || bonus.account_currency;

  let targetMinor = 0n;
  let currentMinor = 0n;
  for (const item of candidateReqs) {
    const reqCurrency = item.req.currency_code || bonus.account_currency;
    if (reqCurrency !== currency) continue;
    const parsedCurrent = parseStrictBigInt(item.req.current_amount_minor ?? "0") ?? 0n;
    targetMinor += item.target;
    currentMinor += parsedCurrent > 0n ? parsedCurrent : 0n;
  }

  if (targetMinor <= 0n) {
    return null;
  }

  const remainingMinor = targetMinor > currentMinor ? targetMinor - currentMinor : 0n;
  const rawBps = (currentMinor * 10000n + targetMinor / 2n) / targetMinor;
  const progressBps = rawBps < 0n ? 0n : rawBps > 10000n ? 10000n : rawBps;
  const progressPct = Number(progressBps / 100n);
  const progressLabel = formatProgressBpsLabel(progressBps);

  const isActive = bonus.status === "active" || bonus.status === "in_progress";
  const isComplete =
    remainingMinor === 0n ||
    bonus.status === "met" ||
    bonus.status === "posted" ||
    bonus.all_requirements_met;

  const deadlineOn =
    bonus.effective_deadline_on ??
    bonus.deadline_on ??
    primaryReq.effective_deadline_on ??
    primaryReq.deadline_on ??
    bonus.earliest_open_deadline ??
    null;

  const daysRemaining =
    deadlineOn && todayIso ? civilDaysBetween(todayIso, deadlineOn) : null;

  let requiredDailyMinor: bigint | null = null;
  let requiredWeeklyMinor: bigint | null = null;
  if (isActive && !isComplete && remainingMinor > 0n && daysRemaining !== null && daysRemaining > 0) {
    const daysBig = BigInt(daysRemaining);
    requiredDailyMinor = (remainingMinor + daysBig - 1n) / daysBig;
    const rawWeekly = (remainingMinor * 7n + daysBig - 1n) / daysBig;
    requiredWeeklyMinor = rawWeekly > remainingMinor ? remainingMinor : rawWeekly;
  }

  let tone: SubProgressTone = "info";
  if (isComplete) {
    tone = "fresh";
  } else if (daysRemaining !== null && daysRemaining < 0 && remainingMinor > 0n) {
    tone = "stale";
  } else if (daysRemaining !== null && daysRemaining <= 14 && remainingMinor > 0n) {
    tone = "aging";
  }

  return {
    targetMinor,
    currentMinor,
    remainingMinor,
    progressBps,
    progressPct,
    progressLabel,
    currency,
    deadlineOn,
    daysRemaining,
    requiredDailyMinor,
    requiredWeeklyMinor,
    isActive,
    isComplete,
    tone,
  };
}

export interface SignupBonusPanelProps {
  client: CaiShenClient;
  account: AccountRowDto;
  bonuses: readonly SignupBonusViewDto[];
  today?: string;
  maskAmounts?: boolean;
  lockEpoch?: number;
  onDataUpdated: () => Promise<void>;
  onLockedError: () => void;
  onBanner?: (banner: BannerMessage | null) => void;
}

export const SignupBonusPanel = memo(function SignupBonusPanel({
  client,
  account,
  bonuses,
  today = "",
  maskAmounts = false,
  lockEpoch = 0,
  onDataUpdated,
  onLockedError,
  onBanner,
}: SignupBonusPanelProps) {
  const { locale, t, formatMoney, formatDate, formatError } = useI18n();
  const { confirm } = useConfirmDialog();
  const { pushToast } = useToast();
  const scale = account.currency_scale ?? defaultCurrencyScale(account.currency);
  const accountBonuses = useMemo(
    () => bonuses.filter((b) => b.account_id === account.id),
    [bonuses, account.id],
  );

  const [statusFilter, setStatusFilter] = useState<SignupBonusFilterMode>("all");
  const filterCounts = useMemo(() => {
    let active = 0;
    let completed = 0;
    for (const b of accountBonuses) {
      if (isSignupBonusActive(b.status)) {
        active += 1;
      } else {
        completed += 1;
      }
    }
    return {
      all: accountBonuses.length,
      active,
      completed,
    };
  }, [accountBonuses]);

  const filteredBonuses = useMemo(() => {
    if (statusFilter === "active") {
      return accountBonuses.filter((b) => isSignupBonusActive(b.status));
    }
    if (statusFilter === "completed") {
      return accountBonuses.filter((b) => !isSignupBonusActive(b.status));
    }
    return accountBonuses;
  }, [accountBonuses, statusFilter]);

  const [modalOpen, setModalOpen] = useState(false);
  const [modalDraft, setModalDraft] = useState<BonusModalDraft>(() =>
    makeDefaultModalDraft(account, today),
  );
  const [modalError, setModalError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [reqAmountDrafts, setReqAmountDrafts] = useState<Record<number, string>>({});
  const [reqCountDrafts, setReqCountDrafts] = useState<Record<number, string>>({});
  const [quickSpendDrafts, setQuickSpendDrafts] = useState<Record<number, string>>({});
  const [quickSpendErrors, setQuickSpendErrors] = useState<Record<number, string>>({});
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const prevLockEpochRef = useRef(lockEpoch);
  const lockEpochRef = useRef(lockEpoch);
  const maskAmountsRef = useRef(maskAmounts);
  const mountedRef = useRef(true);
  const busyRef = useRef(false);
  const initialModalDraftRef = useRef<string>("");
  const noPeekInput = useNoPeekInputMask(maskAmounts, lockEpoch);

  lockEpochRef.current = lockEpoch;
  maskAmountsRef.current = maskAmounts;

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
    busyRef.current = false;
    setStatusFilter("all");
    setModalOpen(false);
    setModalError(null);
    setBusy(false);
    setQuickSpendDrafts({});
    setQuickSpendErrors({});
    setModalDraft(makeDefaultModalDraft(account, today));
  }, [account, lockEpoch, today]);

  const closeForm = () => {
    setModalOpen(false);
    setModalError(null);
  };

  const { handleError } = useScreenActions({
    client,
    onLockedError,
    onBanner,
    onConflict: onDataUpdated,
  });

  useDialogA11y({
    open: modalOpen,
    containerRef: dialogRef,
    onClose: closeForm,
  });

  // Sync inline requirement progress drafts whenever backend rows refresh.
  useEffect(() => {
    const nextAmt: Record<number, string> = {};
    const nextCnt: Record<number, string> = {};
    for (const b of accountBonuses) {
      for (const r of b.requirements) {
        nextAmt[r.id] = minorUnitsToEditableString(r.current_amount_minor, scale);
        nextCnt[r.id] = String(r.current_count);
      }
    }
    setReqAmountDrafts(nextAmt);
    setReqCountDrafts(nextCnt);
  }, [accountBonuses, scale]);

  const localizeStatus = (status: string): string => {
    const found = OFFER_STATUSES.find((s) => s.code === status);
    return found ? t(found.labelKey) : status;
  };

  const localizeReqKind = (kind: string): string => {
    const found = REQUIREMENT_KINDS.find((k) => k.code === kind);
    return found ? t(found.labelKey) : kind;
  };

  const formatRewardSummary = (bonus: SignupBonusViewDto): string => {
    const parts: string[] = [];
    if (bonus.reward_cash_minor != null) {
      const curr = bonus.reward_currency || account.currency;
      const currScale = curr === account.currency ? scale : defaultCurrencyScale(curr);
      parts.push(formatMoney(bonus.reward_cash_minor, curr, currScale));
    }
    if (bonus.reward_points != null) {
      const pts = formatInteger(locale, bonus.reward_points);
      parts.push(bonus.reward_unit ? `${pts} ${bonus.reward_unit}` : pts);
    }
    if (bonus.reward_text) {
      parts.push(bonus.reward_text);
    }
    return parts.join(" · ");
  };

  const renderDaysBadge = (days: number | null | undefined) => {
    if (days == null) return null;
    if (days < 0) {
      return (
        <span className="status-badge status-badge--stale">
          {t("sub-days-overdue", { days: Math.abs(days) })}
        </span>
      );
    }
    if (days === 0) {
      return <span className="status-badge status-badge--stale">{t("sub-days-today")}</span>;
    }
    return (
      <span className={`status-badge ${days <= 30 ? "status-badge--aging" : "status-badge--unknown"}`}>
        {t("sub-days-remaining", { days })}
      </span>
    );
  };

  const openAddModal = () => {
    setModalError(null);
    const nextDraft = makeDefaultModalDraft(account, today);
    initialModalDraftRef.current = JSON.stringify(nextDraft);
    setModalDraft(nextDraft);
    setModalOpen(true);
  };

  const openEditModal = (bonus: SignupBonusViewDto) => {
    setModalError(null);
    const nextDraft = bonusToModalDraft(bonus, scale);
    initialModalDraftRef.current = JSON.stringify(nextDraft);
    setModalDraft(nextDraft);
    setModalOpen(true);
  };

  const isModalDirty = modalOpen && JSON.stringify(modalDraft) !== initialModalDraftRef.current;

  const applyPreset = (preset: "card-cash" | "card-points" | "bank-multi" | "brokerage") => {
    setModalError(null);
    if (preset === "card-cash") {
      setModalDraft((prev) => ({
        ...prev,
        title: t("sub-preset-title-card-cash", { name: account.name }),
        window_days: "90",
        deadline_on: "",
        reward_kind: "cash",
        reward_cash: "500",
        reward_points: "",
        reward_unit: "",
        requirements: [
          {
            ...makeEmptyReq("spend"),
            label: t("sub-preset-req-card-spend"),
            target_amount: "4000",
            window_days: "90",
            original_window_days: "90",
          },
        ],
      }));
    } else if (preset === "card-points") {
      setModalDraft((prev) => ({
        ...prev,
        title: t("sub-preset-title-card-points", { name: account.name }),
        window_days: "90",
        deadline_on: "",
        reward_kind: "points",
        reward_cash: "",
        reward_points: "75000",
        reward_unit: t("sub-preset-unit-points"),
        requirements: [
          {
            ...makeEmptyReq("spend"),
            label: t("sub-preset-req-min-spend"),
            target_amount: "4000",
            window_days: "90",
            original_window_days: "90",
          },
        ],
      }));
    } else if (preset === "bank-multi") {
      setModalDraft((prev) => ({
        ...prev,
        title: t("sub-preset-title-bank-multi", { name: account.name }),
        window_days: "90",
        deadline_on: "",
        reward_kind: "cash",
        reward_cash: "500",
        reward_points: "",
        reward_unit: "",
        requirements: [
          {
            ...makeEmptyReq("debit_transactions"),
            label: t("sub-preset-req-debit-uses"),
            target_count: "20",
            unit_label: t("sub-preset-unit-debit-uses"),
            window_days: "60",
            original_window_days: "60",
          },
          {
            ...makeEmptyReq("direct_deposit"),
            label: t("sub-preset-req-direct-deposit"),
            target_amount: "5000",
            window_days: "90",
            original_window_days: "90",
          },
        ],
      }));
    } else {
      setModalDraft((prev) => ({
        ...prev,
        title: t("sub-preset-title-brokerage", { name: account.name }),
        window_days: "90",
        deadline_on: "",
        reward_kind: "cash",
        reward_cash: "500",
        reward_points: "",
        reward_unit: "",
        requirements: [
          {
            ...makeEmptyReq("deposit_amount"),
            label: t("sub-preset-req-new-deposit"),
            target_amount: "25000",
            window_days: "30",
            original_window_days: "30",
          },
          {
            ...makeEmptyReq("hold_balance"),
            label: t("sub-preset-req-hold-balance"),
            target_amount: "25000",
            window_days: "90",
            original_window_days: "90",
          },
        ],
      }));
    }
  };

  const handleSubmitModal = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) {
      return;
    }
    setModalError(null);

    const title = modalDraft.title.trim();
    const startedOn = modalDraft.started_on.trim();
    if (!title || !startedOn) {
      setModalError(formatError("invalid_constraint"));
      return;
    }

    const windowDays = parseOptionalInt(modalDraft.window_days, 1, 3650);
    if (windowDays === "INVALID") {
      setModalError(formatError("invalid_constraint"));
      return;
    }

    let rewardCashMinor: string | null = null;
    let rewardPoints: string | null = null;
    try {
      if (modalDraft.reward_kind === "cash") {
        rewardCashMinor = parseOptionalMoneyMinor(modalDraft.reward_cash, scale, locale);
      } else if (modalDraft.reward_kind === "points") {
        const pts = parseStrictPointsInteger(modalDraft.reward_points, { allowNegative: false });
        if (pts === "INVALID") {
          setModalError(formatError("invalid_constraint"));
          return;
        }
        rewardPoints = pts;
      }
    } catch {
      setModalError(formatError("invalid_money"));
      return;
    }

    const parsedReqs: Array<NewSignupBonusRequirementInput & { id: number | null }> = [];
    for (let i = 0; i < modalDraft.requirements.length; i += 1) {
      const rd = modalDraft.requirements[i]!;
      let targetAmt: string | null = null;
      try {
        targetAmt = parseOptionalMoneyMinor(rd.target_amount, scale, locale);
      } catch {
        setModalError(formatError("invalid_money"));
        return;
      }
      const targetCnt = parseOptionalInt(rd.target_count, 1, 100000);
      const reqWin = parseOptionalInt(rd.window_days, 1, 3650);
      if (targetCnt === "INVALID" || reqWin === "INVALID") {
        setModalError(formatError("invalid_constraint"));
        return;
      }
      const windowDaysChanged = rd.window_days.trim() !== rd.original_window_days.trim();
      parsedReqs.push({
        id: rd.id,
        sort_order: i,
        kind: rd.kind,
        label: rd.label.trim() || null,
        target_amount_minor: targetAmt,
        currency_code: targetAmt != null ? account.currency : null,
        target_count: targetCnt,
        unit_label: rd.unit_label.trim() || null,
        window_days: reqWin,
        deadline_on: windowDaysChanged ? null : rd.deadline_on.trim() || null,
        completed: rd.id != null && rd.completed ? true : undefined,
        notes: rd.notes.trim() || null,
      });
    }

    const startEpoch = lockEpochRef.current;
    setBusy(true);
    onBanner?.(null);
    try {
      if (modalDraft.editingId === null) {
        const created = await client.createSignupBonus({
          account_id: account.id,
          title,
          status: modalDraft.status || "active",
          started_on: startedOn,
          window_days: windowDays,
          deadline_on: modalDraft.deadline_on.trim() || null,
          reward_kind: modalDraft.reward_kind,
          reward_cash_minor: rewardCashMinor,
          reward_currency: rewardCashMinor != null ? account.currency : null,
          reward_points: rewardPoints,
          reward_unit: modalDraft.reward_unit.trim() || null,
          reward_text: modalDraft.reward_text.trim() || null,
          notes: modalDraft.notes.trim() || null,
          requirements: parsedReqs.map(({ id: _unused, ...rest }) => rest),
        });
        if (!mountedRef.current || lockEpochRef.current !== startEpoch) {
          return;
        }
        const createdStatus = created.status || modalDraft.status || "active";
        const createdIsActive = isSignupBonusActive(createdStatus);
        if (
          (statusFilter === "completed" && createdIsActive) ||
          (statusFilter === "active" && !createdIsActive)
        ) {
          setStatusFilter("all");
        }
        setModalOpen(false);
        await onDataUpdated();
        if (!mountedRef.current || lockEpochRef.current !== startEpoch) {
          return;
        }
        onBanner?.({ kind: "success", text: t("sub-saved-created", { title: created.title }) });
      } else {
        const patch: UpdateSignupBonusPatch = {
          expected_version: modalDraft.editingVersion,
          title,
          status: modalDraft.status,
          started_on: startedOn,
          window_days: windowDays,
          deadline_on: modalDraft.deadline_on.trim() || null,
          reward_kind: modalDraft.reward_kind,
          reward_cash_minor: rewardCashMinor,
          reward_currency: rewardCashMinor != null ? account.currency : null,
          reward_points: rewardPoints,
          reward_unit: modalDraft.reward_unit.trim() || null,
          reward_text: modalDraft.reward_text.trim() || null,
          notes: modalDraft.notes.trim() || null,
        };
        await client.updateSignupBonus(modalDraft.editingId, patch);
        if (!mountedRef.current || lockEpochRef.current !== startEpoch) {
          return;
        }

        const keptIds = new Set(parsedReqs.map((r) => r.id).filter((id): id is number => id != null));
        for (const origId of modalDraft.originalReqIds) {
          if (!mountedRef.current || lockEpochRef.current !== startEpoch) {
            return;
          }
          if (!keptIds.has(origId)) {
            await client.deleteSignupBonusRequirement(origId);
          }
        }
        for (const r of parsedReqs) {
          if (!mountedRef.current || lockEpochRef.current !== startEpoch) {
            return;
          }
          await client.upsertSignupBonusRequirement(modalDraft.editingId, {
            id: r.id,
            sort_order: r.sort_order,
            kind: r.kind,
            label: r.label,
            target_amount_minor: r.target_amount_minor,
            currency_code: r.currency_code,
            target_count: r.target_count,
            unit_label: r.unit_label,
            window_days: r.window_days,
            deadline_on: r.deadline_on ?? null,
            completed: r.completed ?? null,
            notes: r.notes ?? null,
          });
        }
        if (!mountedRef.current || lockEpochRef.current !== startEpoch) {
          return;
        }
        setModalOpen(false);
        await onDataUpdated();
        if (!mountedRef.current || lockEpochRef.current !== startEpoch) {
          return;
        }
        onBanner?.({ kind: "success", text: t("sub-saved-updated", { title }) });
      }
    } catch (err) {
      if (mountedRef.current && lockEpochRef.current === startEpoch) {
        handleError(err);
      }
    } finally {
      if (mountedRef.current && lockEpochRef.current === startEpoch) {
        setBusy(false);
      }
    }
  };

  const handleIncrementReq = async (req: SignupBonusRequirementViewDto) => {
    setBusy(true);
    onBanner?.(null);
    try {
      await client.updateSignupBonusRequirementProgress(req.id, {
        current_count: req.current_count + 1,
      });
      await onDataUpdated();
      onBanner?.({ kind: "success", text: t("sub-progress-saved") });
    } catch (err) {
      handleError(err);
    } finally {
      setBusy(false);
    }
  };

  const handleSaveReqProgress = async (req: SignupBonusRequirementViewDto) => {
    const startEpoch = lockEpochRef.current;
    const reqCurr = req.currency_code || account.currency;
    const reqScale =
      reqCurr === account.currency ? scale : defaultCurrencyScale(reqCurr);
    let amountMinor: string | null = null;
    if (req.target_amount_minor != null) {
      const amountKey = `sub-req-amt-${req.id}`;
      if (!(req.id in reqAmountDrafts) || noPeekInput.isHidden(amountKey)) {
        amountMinor = req.current_amount_minor ?? "0";
      } else {
        try {
          const parsed = parseOptionalMoneyMinor(reqAmountDrafts[req.id] ?? "", reqScale, locale);
          amountMinor = parsed ?? "0";
        } catch {
          onBanner?.({ kind: "error", text: formatError("invalid_money") });
          return;
        }
      }
    }
    let countVal: number | null = null;
    if (req.target_count != null) {
      if (!(req.id in reqCountDrafts)) {
        countVal = req.current_count;
      } else {
        const parsedCount = parseOptionalInt(reqCountDrafts[req.id] ?? "0", 0, 1000000);
        if (parsedCount === "INVALID") {
          onBanner?.({ kind: "error", text: formatError("invalid_constraint") });
          return;
        }
        countVal = parsedCount ?? 0;
      }
    }

    setBusy(true);
    onBanner?.(null);
    try {
      await client.updateSignupBonusRequirementProgress(req.id, {
        current_amount_minor: amountMinor,
        current_count: countVal,
      });
      if (!mountedRef.current || lockEpochRef.current !== startEpoch) {
        return;
      }
      await onDataUpdated();
      if (!mountedRef.current || lockEpochRef.current !== startEpoch) {
        return;
      }
      onBanner?.({ kind: "success", text: t("sub-progress-saved") });
    } catch (err) {
      if (mountedRef.current && lockEpochRef.current === startEpoch) {
        handleError(err);
      }
    } finally {
      if (mountedRef.current && lockEpochRef.current === startEpoch) {
        setBusy(false);
      }
    }
  };

  const handleAddSpendDelta = async (
    req: SignupBonusRequirementViewDto,
    deltaMinor: bigint,
    reqCurr: string,
    reqScale: number,
  ) => {
    if (busyRef.current || busy) {
      return;
    }
    const nextMinor = computeAddedSpendMinor(req.current_amount_minor, deltaMinor);
    if (nextMinor === null) {
      const msg = deltaMinor > 0n ? formatError("overflow") : t("sub-quick-spend-invalid");
      setQuickSpendErrors((prev) => ({ ...prev, [req.id]: msg }));
      onBanner?.({ kind: "error", text: msg });
      return;
    }

    const epochAtStart = lockEpochRef.current;
    busyRef.current = true;
    setBusy(true);
    setQuickSpendErrors((prev) => {
      if (!(req.id in prev)) return prev;
      const next = { ...prev };
      delete next[req.id];
      return next;
    });
    onBanner?.(null);
    try {
      await client.updateSignupBonusRequirementProgress(req.id, {
        current_amount_minor: nextMinor.toString(),
      });
      if (!mountedRef.current || lockEpochRef.current !== epochAtStart) {
        return;
      }
      setQuickSpendDrafts((prev) => {
        if (!(req.id in prev) || prev[req.id] === "") return prev;
        return { ...prev, [req.id]: "" };
      });
      await onDataUpdated();
      if (!mountedRef.current || lockEpochRef.current !== epochAtStart) {
        return;
      }
      const feedbackText = maskAmountsRef.current
        ? t("sub-quick-spend-added-masked")
        : t("sub-quick-spend-added", {
            delta: formatMoney(deltaMinor.toString(), reqCurr, reqScale),
            total: formatMoney(nextMinor.toString(), reqCurr, reqScale),
          });
      pushToast({ kind: "success", text: feedbackText });
      onBanner?.({ kind: "success", text: feedbackText });
    } catch (err) {
      if (mountedRef.current && lockEpochRef.current === epochAtStart) {
        handleError(err);
      }
    } finally {
      if (mountedRef.current && lockEpochRef.current === epochAtStart) {
        busyRef.current = false;
        setBusy(false);
      }
    }
  };

  const handleAddCustomSpend = async (
    req: SignupBonusRequirementViewDto,
    reqCurr: string,
    reqScale: number,
  ) => {
    if (busyRef.current || busy) {
      return;
    }
    const raw = (quickSpendDrafts[req.id] ?? "").trim();
    const parsed = parseBalanceExpressionToMinor(raw, reqScale, locale);
    if (!parsed.ok) {
      const msg = parsed.error === "overflow" ? formatError("overflow") : t("sub-quick-spend-invalid");
      setQuickSpendErrors((prev) => ({ ...prev, [req.id]: msg }));
      return;
    }
    if (parsed.minor <= 0n) {
      setQuickSpendErrors((prev) => ({ ...prev, [req.id]: t("sub-quick-spend-invalid") }));
      return;
    }
    await handleAddSpendDelta(req, parsed.minor, reqCurr, reqScale);
  };

  const handleToggleReqComplete = async (req: SignupBonusRequirementViewDto, checked: boolean) => {
    setBusy(true);
    onBanner?.(null);
    try {
      await client.updateSignupBonusRequirementProgress(req.id, {
        completed: checked,
      });
      await onDataUpdated();
      onBanner?.({ kind: "success", text: t("sub-progress-saved") });
    } catch (err) {
      handleError(err);
    } finally {
      setBusy(false);
    }
  };

  const handleMarkPosted = async (bonus: SignupBonusViewDto) => {
    setBusy(true);
    onBanner?.(null);
    try {
      const updated = await client.updateSignupBonus(bonus.id, {
        expected_version: bonus.version,
        status: "posted",
        received_on: today || null,
      });
      await onDataUpdated();
      onBanner?.({ kind: "success", text: t("sub-saved-updated", { title: updated.title }) });
    } catch (err) {
      handleError(err);
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteBonus = async (bonusId: number) => {
    if (busyRef.current) {
      return;
    }
    const startEpoch = lockEpochRef.current;
    const target = accountBonuses.find((b) => b.id === bonusId);
    busyRef.current = true;
    const ok = await confirm({
      message: target
        ? t("confirm-delete-bonus-prompt", { name: target.title })
        : t("confirm-delete-prompt"),
      respectDeleteSetting: true,
    });
    if (!ok || !mountedRef.current || lockEpochRef.current !== startEpoch) {
      if (lockEpochRef.current === startEpoch) {
        busyRef.current = false;
      }
      return;
    }
    setBusy(true);
    onBanner?.(null);
    try {
      await client.deleteSignupBonus(bonusId);
      if (!mountedRef.current || lockEpochRef.current !== startEpoch) {
        return;
      }
      await onDataUpdated();
      if (!mountedRef.current || lockEpochRef.current !== startEpoch) {
        return;
      }
      pushToast({ kind: "success", text: t("sub-saved-deleted") });
    } catch (err) {
      if (mountedRef.current && lockEpochRef.current === startEpoch) {
        handleError(err);
      }
    } finally {
      if (lockEpochRef.current === startEpoch) {
        busyRef.current = false;
        if (mountedRef.current) {
          setBusy(false);
        }
      }
    }
  };

  return (
    <section
      className="sub-panel"
      aria-label={`${account.name} ${t("sub-panel-title")}`}
      data-testid={`sub-panel-${account.id}`}
    >
      <div className="sub-panel-header">
        <div className="sub-bonus-meta">
          <strong>{t("sub-panel-title")}</strong>
          <span className="tag-badge mono-num">{accountBonuses.length}</span>
        </div>
        <LedgerWriteButton
          type="button"
          className="btn-sm"
          disabled={busy}
          aria-expanded={modalOpen}
          aria-controls={`sub-form-${account.id}`}
          data-testid={`sub-add-btn-${account.id}`}
          onClick={() => (modalOpen ? closeForm() : openAddModal())}
        >
          {modalOpen ? t("sub-hide-form") : t("sub-add-btn")}
        </LedgerWriteButton>
      </div>

      {accountBonuses.length > 0 && (
        <div
          className="sub-filter-bar"
          role="group"
          aria-label={t("sub-filter-aria")}
          data-testid="sub-status-filter"
        >
          {(
            [
              { key: "all", labelKey: "sub-filter-all", count: filterCounts.all },
              { key: "active", labelKey: "sub-filter-active", count: filterCounts.active },
              { key: "completed", labelKey: "sub-filter-completed", count: filterCounts.completed },
            ] as const
          ).map((item) => {
            const isSelected = statusFilter === item.key;
            return (
              <button
                key={item.key}
                type="button"
                className={`status-filter-btn sub-filter-pill${isSelected ? " status-filter-btn--active sub-filter-pill--active" : ""}`}
                aria-pressed={isSelected}
                data-testid={`sub-filter-${item.key}`}
                onClick={() => setStatusFilter(item.key)}
              >
                <span>{t(item.labelKey)}</span>{" "}
                <span className="sub-filter-count mono-num">({item.count})</span>
              </button>
            );
          })}
        </div>
      )}

      {accountBonuses.length === 0 ? (
        <EmptyState compact message={t("sub-empty")} />
      ) : filteredBonuses.length === 0 ? (
        <EmptyState
          compact
          variant="filtered"
          testId="sub-filter-empty"
          message={t("sub-filter-empty")}
          actionLabel={t("sub-filter-show-all")}
          onAction={() => setStatusFilter("all")}
          actionTestId="sub-filter-reset-btn"
        />
      ) : (
        <div className="sub-bonus-list">
          {filteredBonuses.map((bonus) => {
            const rewardSummary = formatRewardSummary(bonus);
            const spendMetrics = computeSubMetrics(bonus, today);
            const metricsScale =
              spendMetrics && spendMetrics.currency !== account.currency
                ? defaultCurrencyScale(spendMetrics.currency)
                : scale;
            const displayPct = spendMetrics
              ? spendMetrics.isComplete
                ? 100
                : spendMetrics.progressPct
              : 0;
            const displayLabel = spendMetrics
              ? spendMetrics.isComplete
                ? "100%"
                : spendMetrics.progressLabel
              : "";
            return (
              <div
                key={bonus.id}
                className="sub-bonus-card"
                data-testid={`sub-bonus-card-${bonus.id}`}
                data-search-record={`signup_bonus:${bonus.id}`}
              >
                <div className="sub-bonus-header">
                  <div className="sub-bonus-meta">
                    <strong>{bonus.title}</strong>
                    <span
                      className={statusBadgeClass(bonus.status)}
                      data-testid={`sub-bonus-status-${bonus.id}`}
                    >
                      {localizeStatus(bonus.status)}
                    </span>
                    {rewardSummary && (
                      <MaskedValue
                        value={rewardSummary}
                        masked={maskAmounts}
                        className="tag-badge mono-num"
                        testId={`sub-bonus-reward-${bonus.id}`}
                      />
                    )}
                    {bonus.effective_deadline_on && (
                      <span
                        className="field-hint mono-num"
                        data-testid={`sub-bonus-deadline-${bonus.id}`}
                      >
                        {t("sub-deadline-on", { date: formatDate(bonus.effective_deadline_on) })}
                      </span>
                    )}
                    {bonus.status === "active" && renderDaysBadge(bonus.days_remaining)}
                    {bonus.all_requirements_met && (
                      <span
                        className="status-badge status-badge--fresh"
                        data-testid={`sub-bonus-all-met-${bonus.id}`}
                      >
                        {t("sub-all-met-badge")}
                      </span>
                    )}
                  </div>

                  <div className="btn-row">
                    {(bonus.status === "active" || bonus.status === "met") && (
                      <LedgerWriteButton
                        type="button"
                        className="btn-sm btn-primary"
                        disabled={busy}
                        data-testid={`sub-mark-posted-${bonus.id}`}
                        onClick={() => void handleMarkPosted(bonus)}
                      >
                        {t("sub-mark-posted")}
                      </LedgerWriteButton>
                    )}
                    <LedgerWriteButton
                      type="button"
                      className="btn-sm"
                      disabled={busy}
                      data-testid={`sub-edit-btn-${bonus.id}`}
                      onClick={() => openEditModal(bonus)}
                    >
                      {t("sub-edit-bonus")}
                    </LedgerWriteButton>
                    <LedgerWriteButton
                      type="button"
                      className="btn-sm btn-danger"
                      disabled={busy}
                      data-testid={`sub-delete-btn-${bonus.id}`}
                      onClick={() => void handleDeleteBonus(bonus.id)}
                    >
                      {t("sub-delete-bonus")}
                    </LedgerWriteButton>
                  </div>
                </div>

                {bonus.notes && (
                  <div className="field-hint" data-testid={`sub-bonus-notes-${bonus.id}`}>
                    {bonus.notes}
                  </div>
                )}

                {spendMetrics && (
                  <div
                    className="sub-progress-wrap"
                    data-testid={`sub-progress-wrap-${bonus.id}`}
                  >
                    <div className="sub-progress-row">
                      <div
                        className={
                          maskAmounts
                            ? "sub-progress-track sub-progress-track--masked"
                            : "sub-progress-track"
                        }
                        role="progressbar"
                        aria-valuenow={maskAmounts ? undefined : displayPct}
                        aria-valuemin={0}
                        aria-valuemax={100}
                        aria-label={t("sub-progress-aria", { title: bonus.title })}
                        data-testid={`sub-progress-bar-${bonus.id}`}
                        data-tone={maskAmounts ? "masked" : spendMetrics.tone}
                        data-masked={maskAmounts ? "true" : "false"}
                      >
                        <div
                          className={
                            maskAmounts
                              ? "sub-progress-fill sub-progress-fill--masked"
                              : `sub-progress-fill sub-progress-fill--${spendMetrics.tone}`
                          }
                          style={maskAmounts ? undefined : { width: `${displayPct}%` }}
                        />
                      </div>
                      <MaskedValue
                        value={displayLabel}
                        masked={maskAmounts}
                        className="mono-num field-hint"
                        testId={`sub-progress-pct-${bonus.id}`}
                      />
                    </div>

                    <div className="sub-metrics-row">
                      {spendMetrics.isComplete ? (
                        !maskAmounts ? (
                          <span
                            className="sub-metric-pill sub-metric-pill--fresh"
                            data-testid={`sub-remaining-${bonus.id}`}
                          >
                            {t("sub-target-met")}
                          </span>
                        ) : (
                          <MaskedValue
                            value={t("sub-target-met")}
                            masked
                            className="sub-metric-pill mono-num"
                            testId={`sub-remaining-${bonus.id}`}
                          />
                        )
                      ) : (
                        <MaskedValue
                          value={t("sub-remaining-amount", {
                            amount: formatMoney(
                              spendMetrics.remainingMinor.toString(),
                              spendMetrics.currency,
                              metricsScale,
                            ),
                          })}
                          masked={maskAmounts}
                          className="sub-metric-pill mono-num"
                          testId={`sub-remaining-${bonus.id}`}
                        />
                      )}

                      {spendMetrics.daysRemaining !== null &&
                        spendMetrics.isActive &&
                        (!spendMetrics.isComplete || maskAmounts) && (
                          <span
                            className={
                              maskAmounts
                                ? "sub-metric-pill mono-num"
                                : spendMetrics.daysRemaining <= 0
                                  ? "sub-metric-pill sub-metric-pill--stale mono-num"
                                  : spendMetrics.daysRemaining <= 30
                                    ? "sub-metric-pill sub-metric-pill--aging mono-num"
                                    : "sub-metric-pill mono-num"
                            }
                            data-testid={`sub-deadline-pill-${bonus.id}`}
                          >
                            {spendMetrics.daysRemaining < 0
                              ? t("sub-overdue-days", {
                                  days: Math.abs(spendMetrics.daysRemaining),
                                })
                              : spendMetrics.daysRemaining === 0
                                ? t("sub-due-today")
                                : t("sub-days-left", { days: spendMetrics.daysRemaining })}
                          </span>
                        )}

                      {!maskAmounts &&
                        spendMetrics.requiredDailyMinor !== null &&
                        spendMetrics.requiredWeeklyMinor !== null && (
                          <span
                            className="sub-metric-pill mono-num"
                            data-testid={`sub-pace-${bonus.id}`}
                          >
                            {t("sub-pace-daily-weekly", {
                              daily: formatMoney(
                                spendMetrics.requiredDailyMinor.toString(),
                                spendMetrics.currency,
                                metricsScale,
                              ),
                              weekly: formatMoney(
                                spendMetrics.requiredWeeklyMinor.toString(),
                                spendMetrics.currency,
                                metricsScale,
                              ),
                            })}
                          </span>
                        )}
                    </div>
                  </div>
                )}

                {bonus.requirements.length > 0 && (
                  <div className="sub-req-list">
                    {bonus.requirements.map((req) => {
                      const pct = Math.max(0, Math.min(100, Math.floor(req.progress_bps / 100)));
                      const reqCurr = req.currency_code || account.currency;
                      const reqScale =
                        reqCurr === account.currency ? scale : defaultCurrencyScale(reqCurr);
                      const maskReqBar = maskAmounts && req.target_amount_minor != null;

                      return (
                        <div
                          key={req.id}
                          className="sub-req-row"
                          data-testid={`sub-req-row-${req.id}`}
                        >
                          <div className="sub-req-top">
                            <div className="sub-bonus-meta">
                              <span className="tag-badge">{localizeReqKind(req.kind)}</span>
                              {req.label && <span>{req.label}</span>}
                              {req.target_amount_minor != null && (
                                <MaskedValue
                                  value={t("sub-progress-amount", {
                                    current: formatMoney(req.current_amount_minor, reqCurr, reqScale),
                                    target: formatMoney(req.target_amount_minor, reqCurr, reqScale),
                                  })}
                                  masked={maskAmounts}
                                  className="mono-num text-strong"
                                  testId={`sub-req-amount-summary-${req.id}`}
                                />
                              )}
                              {req.target_count != null && (
                                <span
                                  className="mono-num text-strong"
                                  data-testid={`sub-req-count-summary-${req.id}`}
                                >
                                  {t("sub-progress-count", {
                                    current: formatInteger(locale, req.current_count),
                                    target: formatInteger(locale, req.target_count),
                                    unit: req.unit_label ?? "",
                                  })}
                                </span>
                              )}
                            </div>

                            <div className="sub-bonus-meta">
                              {req.effective_deadline_on && (
                                <span className="field-hint mono-num">
                                  {t("sub-deadline-on", {
                                    date: formatDate(req.effective_deadline_on),
                                  })}
                                </span>
                              )}
                              {!req.satisfied && renderDaysBadge(req.days_remaining)}
                            </div>
                          </div>

                          <div className="sub-progress-row">
                            <div
                              className={
                                maskReqBar
                                  ? "sub-progress-track sub-progress-track--masked"
                                  : "sub-progress-track"
                              }
                              role="progressbar"
                              aria-valuenow={maskReqBar ? undefined : pct}
                              aria-valuemin={0}
                              aria-valuemax={100}
                              aria-label={req.label || localizeReqKind(req.kind)}
                            >
                              <div
                                className={
                                  maskReqBar
                                    ? "sub-progress-fill sub-progress-fill--masked"
                                    : `sub-progress-fill ${req.satisfied ? "sub-progress-fill--done" : ""}`
                                }
                                style={maskReqBar ? undefined : { width: `${pct}%` }}
                              />
                            </div>
                            <MaskedValue
                              value={`${pct}%`}
                              masked={maskReqBar}
                              className="mono-num field-hint"
                              testId={`sub-req-pct-${req.id}`}
                            />
                          </div>

                          <div className="sub-req-controls">
                            {req.target_count != null && (
                              <>
                                <LedgerWriteButton
                                  type="button"
                                  className="btn-sm"
                                  disabled={busy}
                                  data-testid={`sub-req-inc-${req.id}`}
                                  onClick={() => void handleIncrementReq(req)}
                                >
                                  {t("sub-increment-one")}
                                </LedgerWriteButton>
                                <LedgerWriteInput
                                  type="number"
                                  min={0}
                                  style={{ width: "84px" }}
                                  aria-label={`${req.label || localizeReqKind(req.kind)} ${t("sub-current-count-label")}`}
                                  data-testid={`sub-req-count-input-${req.id}`}
                                  value={reqCountDrafts[req.id] ?? String(req.current_count)}
                                  disabled={busy}
                                  onChange={(e) =>
                                    setReqCountDrafts((prev) => ({
                                      ...prev,
                                      [req.id]: e.target.value,
                                    }))
                                  }
                                />
                              </>
                            )}
                            {req.target_amount_minor != null && (() => {
                              const amtKey = `sub-req-amt-${req.id}`;
                              const hidden = noPeekInput.isHidden(amtKey);
                              return (
                                <LedgerWriteInput
                                  type="text"
                                  className={`mono-num${maskAmounts && !hidden ? " amount-masked" : ""}`}
                                  style={{ width: "112px" }}
                                  aria-label={`${req.label || localizeReqKind(req.kind)} ${t("sub-current-amount-label")}`}
                                  data-testid={`sub-req-amount-input-${req.id}`}
                                  placeholder={hidden ? "••••" : undefined}
                                  value={
                                    hidden
                                      ? ""
                                      : (reqAmountDrafts[req.id] ??
                                          minorUnitsToEditableString(req.current_amount_minor, reqScale))
                                  }
                                  disabled={busy}
                                  onChange={(e) => {
                                    noPeekInput.markEdited(amtKey);
                                    const nextVal = e.target.value;
                                    setReqAmountDrafts((prev) => ({
                                      ...prev,
                                      [req.id]: nextVal,
                                    }));
                                  }}
                                />
                              );
                            })()}
                            {(req.target_amount_minor != null || req.target_count != null) && (
                              <LedgerWriteButton
                                type="button"
                                className="btn-sm btn-primary"
                                disabled={busy}
                                data-testid={`sub-req-save-${req.id}`}
                                onClick={() => void handleSaveReqProgress(req)}
                              >
                                {t("sub-save-progress")}
                              </LedgerWriteButton>
                            )}
                            <label className="checkbox-row">
                              <LedgerWriteInput
                                type="checkbox"
                                checked={req.satisfied}
                                disabled={busy}
                                data-testid={`sub-req-complete-${req.id}`}
                                onChange={(e) => void handleToggleReqComplete(req, e.target.checked)}
                              />
                              <span>{t("sub-completed-label")}</span>
                            </label>
                          </div>

                          {isSignupBonusActive(bonus.status) && req.target_amount_minor != null && (
                            <div
                              className="sub-quick-spend-row"
                              role="group"
                              aria-label={t("sub-quick-spend-aria", {
                                label: req.label || localizeReqKind(req.kind),
                              })}
                              data-testid={`sub-quick-spend-${req.id}`}
                            >
                              <div className="sub-quick-spend-presets">
                                {QUICK_SPEND_MAJOR_PRESETS.map((major) => {
                                  const deltaMinor = majorPresetToMinor(major, reqScale);
                                  const formattedDelta = formatMoney(
                                    deltaMinor.toString(),
                                    reqCurr,
                                    reqScale,
                                  );
                                  return (
                                    <LedgerWriteButton
                                      key={major.toString()}
                                      type="button"
                                      className="btn-sm mono-num"
                                      disabled={busy}
                                      aria-label={t("sub-quick-spend-preset-aria", {
                                        amount: formattedDelta,
                                        label: req.label || localizeReqKind(req.kind),
                                      })}
                                      data-testid={`sub-quick-spend-preset-${req.id}-${major.toString()}`}
                                      onClick={() =>
                                        void handleAddSpendDelta(req, deltaMinor, reqCurr, reqScale)
                                      }
                                    >
                                      +{formattedDelta}
                                    </LedgerWriteButton>
                                  );
                                })}
                              </div>
                              <div className="sub-quick-spend-custom">
                                <LedgerWriteInput
                                  type="text"
                                  className="mono-num sub-quick-spend-input"
                                  aria-label={t("sub-quick-spend-input-aria", {
                                    label: req.label || localizeReqKind(req.kind),
                                  })}
                                  placeholder={t("sub-quick-spend-placeholder")}
                                  data-testid={`sub-quick-spend-input-${req.id}`}
                                  value={quickSpendDrafts[req.id] ?? ""}
                                  disabled={busy}
                                  onChange={(e) => {
                                    const nextVal = e.target.value;
                                    setQuickSpendDrafts((prev) => ({ ...prev, [req.id]: nextVal }));
                                    setQuickSpendErrors((prev) => {
                                      if (!(req.id in prev)) return prev;
                                      const next = { ...prev };
                                      delete next[req.id];
                                      return next;
                                    });
                                  }}
                                  onKeyDown={(e) => {
                                    if (e.key === "Enter") {
                                      e.preventDefault();
                                      void handleAddCustomSpend(req, reqCurr, reqScale);
                                    } else if (e.key === "Escape") {
                                      e.preventDefault();
                                      setQuickSpendDrafts((prev) => ({ ...prev, [req.id]: "" }));
                                      setQuickSpendErrors((prev) => {
                                        if (!(req.id in prev)) return prev;
                                        const next = { ...prev };
                                        delete next[req.id];
                                        return next;
                                      });
                                    }
                                  }}
                                />
                                <LedgerWriteButton
                                  type="button"
                                  className="btn-sm"
                                  disabled={busy || !(quickSpendDrafts[req.id] ?? "").trim()}
                                  data-testid={`sub-quick-spend-add-${req.id}`}
                                  onClick={() => void handleAddCustomSpend(req, reqCurr, reqScale)}
                                >
                                  {t("sub-quick-spend-add-btn")}
                                </LedgerWriteButton>
                              </div>
                              {quickSpendErrors[req.id] && (
                                <span
                                  className="sub-quick-spend-error"
                                  role="alert"
                                  data-testid={`sub-quick-spend-error-${req.id}`}
                                >
                                  {quickSpendErrors[req.id]}
                                </span>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {modalOpen && (
        <div
          id={`sub-form-${account.id}`}
          ref={dialogRef}
          tabIndex={-1}
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby={`sub-modal-title-${account.id}`}
          data-testid={`sub-modal-${account.id}`}
          onClick={(e) => {
            if (e.target === e.currentTarget && !busy && !isModalDirty) {
              closeForm();
            }
          }}
        >
          <LedgerWriteForm
            className="modal-card modal-card--wide"
            aria-busy={busy || undefined}
            onSubmit={(e) => void handleSubmitModal(e)}
          >
            <div className="modal-header">
              <h2 id={`sub-modal-title-${account.id}`}>
                {modalDraft.editingId === null
                  ? t("sub-modal-add-title")
                  : t("sub-modal-edit-title")}
              </h2>
              <button type="button" className="btn-sm btn-subtle" disabled={busy} onClick={closeForm}>
                {t("settings-close")}
              </button>
            </div>

            {modalDraft.editingId === null && (
              <div className="sub-preset-row">
                <span className="field-label">{t("sub-presets-label")}:</span>
                <button
                  type="button"
                  className="btn-sm"
                  data-testid="sub-preset-card-cash"
                  onClick={() => applyPreset("card-cash")}
                >
                  {t("sub-preset-card-cash")}
                </button>
                <button
                  type="button"
                  className="btn-sm"
                  data-testid="sub-preset-card-points"
                  onClick={() => applyPreset("card-points")}
                >
                  {t("sub-preset-card-points")}
                </button>
                <button
                  type="button"
                  className="btn-sm"
                  data-testid="sub-preset-bank-multi"
                  onClick={() => applyPreset("bank-multi")}
                >
                  {t("sub-preset-bank-multi")}
                </button>
                <button
                  type="button"
                  className="btn-sm"
                  data-testid="sub-preset-brokerage"
                  onClick={() => applyPreset("brokerage")}
                >
                  {t("sub-preset-brokerage")}
                </button>
              </div>
            )}

            <StatusBanner
              banner={modalError ? { kind: "error", text: modalError } : null}
              onDismiss={() => setModalError(null)}
            />

            <div className="form-grid-2">
              <label className="field">
                <span className="field-label">{t("sub-field-title")}</span>
                <input
                  type="text"
                  data-autofocus="true"
                  required
                  value={modalDraft.title}
                  onChange={(e) => setModalDraft((p) => ({ ...p, title: e.target.value }))}
                />
              </label>

              <label className="field">
                <span className="field-label">{t("sub-field-status")}</span>
                <select
                  value={modalDraft.status}
                  onChange={(e) => setModalDraft((p) => ({ ...p, status: e.target.value }))}
                >
                  {OFFER_STATUSES.map((s) => (
                    <option key={s.code} value={s.code}>
                      {t(s.labelKey)}
                    </option>
                  ))}
                </select>
              </label>

              <div className="field">
                <label className="field-label" htmlFor={`sub-started-on-${account.id}`}>{t("sub-field-started-on")}</label>
                <DateInputWithToday
                  id={`sub-started-on-${account.id}`}
                  today={today}
                  required
                  disabled={busy}
                  value={modalDraft.started_on}
                  onChange={(next) => setModalDraft((p) => ({ ...p, started_on: next }))}
                />
              </div>

              <label className="field">
                <span className="field-label">{t("sub-field-window-days")}</span>
                <input
                  type="number"
                  min={1}
                  value={modalDraft.window_days}
                  onChange={(e) => setModalDraft((p) => ({ ...p, window_days: e.target.value }))}
                />
              </label>

              <div className="field">
                <label className="field-label" htmlFor={`sub-deadline-on-${account.id}`}>{t("sub-field-deadline-on")}</label>
                <DateInputWithToday
                  id={`sub-deadline-on-${account.id}`}
                  today={today}
                  disabled={busy}
                  value={modalDraft.deadline_on}
                  onChange={(next) => setModalDraft((p) => ({ ...p, deadline_on: next }))}
                />
              </div>

              <label className="field">
                <span className="field-label">{t("sub-field-reward-kind")}</span>
                <select
                  value={modalDraft.reward_kind}
                  onChange={(e) => setModalDraft((p) => ({ ...p, reward_kind: e.target.value }))}
                >
                  {REWARD_KINDS.map((rk) => (
                    <option key={rk.code} value={rk.code}>
                      {t(rk.labelKey)}
                    </option>
                  ))}
                </select>
              </label>

              {modalDraft.reward_kind === "cash" && (
                <label className="field">
                  <span className="field-label">{t("sub-field-reward-cash")}</span>
                  <input
                    type="text"
                    value={modalDraft.reward_cash}
                    onChange={(e) => setModalDraft((p) => ({ ...p, reward_cash: e.target.value }))}
                  />
                </label>
              )}

              {modalDraft.reward_kind === "points" && (
                <>
                  <label className="field">
                    <span className="field-label">{t("sub-field-reward-points")}</span>
                    <input
                      type="text"
                      value={modalDraft.reward_points}
                      onChange={(e) =>
                        setModalDraft((p) => ({ ...p, reward_points: e.target.value }))
                      }
                    />
                  </label>
                  <label className="field">
                    <span className="field-label">{t("sub-field-reward-unit")}</span>
                    <input
                      type="text"
                      value={modalDraft.reward_unit}
                      onChange={(e) =>
                        setModalDraft((p) => ({ ...p, reward_unit: e.target.value }))
                      }
                    />
                  </label>
                </>
              )}

              <label className="field">
                <span className="field-label">{t("sub-field-reward-text")}</span>
                <input
                  type="text"
                  value={modalDraft.reward_text}
                  onChange={(e) => setModalDraft((p) => ({ ...p, reward_text: e.target.value }))}
                />
              </label>
            </div>

            <label className="field">
              <span className="field-label">{t("sub-field-notes")}</span>
              <textarea
                rows={2}
                value={modalDraft.notes}
                onChange={(e) => setModalDraft((p) => ({ ...p, notes: e.target.value }))}
              />
            </label>

            {/* Composable multi-requirement builder */}
            <div className="sub-panel">
              <div className="sub-panel-header">
                <strong>{t("sub-reqs-heading")}</strong>
                <LedgerWriteButton
                  type="button"
                  className="btn-sm"
                  data-testid="sub-modal-add-req-btn"
                  onClick={() =>
                    setModalDraft((p) => ({
                      ...p,
                      requirements: [...p.requirements, makeEmptyReq("custom")],
                    }))
                  }
                >
                  {t("sub-req-add-btn")}
                </LedgerWriteButton>
              </div>

              {modalDraft.requirements.map((req, idx) => (
                <div
                  key={idx}
                  className="sub-req-builder-card"
                  data-testid={`sub-modal-req-${idx}`}
                >
                  <div className="row-between">
                    <strong>#{idx + 1}</strong>
                    <button
                      type="button"
                      className="btn-sm btn-subtle"
                      onClick={() =>
                        setModalDraft((p) => ({
                          ...p,
                          requirements: p.requirements.filter((_, i) => i !== idx),
                        }))
                      }
                    >
                      {t("sub-req-remove-btn")}
                    </button>
                  </div>
                  <div className="form-grid-2">
                    <label className="field">
                      <span className="field-label">{t("sub-req-kind")}</span>
                      <select
                        aria-label={`${t("sub-req-kind")} ${idx + 1}`}
                        value={req.kind}
                        onChange={(e) =>
                          setModalDraft((p) => ({
                            ...p,
                            requirements: p.requirements.map((item, i) =>
                              i === idx ? { ...item, kind: e.target.value } : item,
                            ),
                          }))
                        }
                      >
                        {REQUIREMENT_KINDS.map((rk) => (
                          <option key={rk.code} value={rk.code}>
                            {t(rk.labelKey)}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="field">
                      <span className="field-label">{t("sub-req-label")}</span>
                      <input
                        type="text"
                        aria-label={`${t("sub-req-label")} ${idx + 1}`}
                        value={req.label}
                        onChange={(e) =>
                          setModalDraft((p) => ({
                            ...p,
                            requirements: p.requirements.map((item, i) =>
                              i === idx ? { ...item, label: e.target.value } : item,
                            ),
                          }))
                        }
                      />
                    </label>
                    <label className="field">
                      <span className="field-label">{t("sub-req-target-amount")}</span>
                      <input
                        type="text"
                        aria-label={`${t("sub-req-target-amount")} ${idx + 1}`}
                        value={req.target_amount}
                        onChange={(e) =>
                          setModalDraft((p) => ({
                            ...p,
                            requirements: p.requirements.map((item, i) =>
                              i === idx ? { ...item, target_amount: e.target.value } : item,
                            ),
                          }))
                        }
                      />
                    </label>
                    <label className="field">
                      <span className="field-label">{t("sub-req-target-count")}</span>
                      <input
                        type="number"
                        min={1}
                        aria-label={`${t("sub-req-target-count")} ${idx + 1}`}
                        value={req.target_count}
                        onChange={(e) =>
                          setModalDraft((p) => ({
                            ...p,
                            requirements: p.requirements.map((item, i) =>
                              i === idx ? { ...item, target_count: e.target.value } : item,
                            ),
                          }))
                        }
                      />
                    </label>
                    <label className="field">
                      <span className="field-label">{t("sub-req-unit-label")}</span>
                      <input
                        type="text"
                        aria-label={`${t("sub-req-unit-label")} ${idx + 1}`}
                        value={req.unit_label}
                        onChange={(e) =>
                          setModalDraft((p) => ({
                            ...p,
                            requirements: p.requirements.map((item, i) =>
                              i === idx ? { ...item, unit_label: e.target.value } : item,
                            ),
                          }))
                        }
                      />
                    </label>
                    <label className="field">
                      <span className="field-label">{t("sub-req-window-days")}</span>
                      <input
                        type="number"
                        min={1}
                        aria-label={`${t("sub-req-window-days")} ${idx + 1}`}
                        value={req.window_days}
                        onChange={(e) =>
                          setModalDraft((p) => ({
                            ...p,
                            requirements: p.requirements.map((item, i) =>
                              i === idx ? { ...item, window_days: e.target.value } : item,
                            ),
                          }))
                        }
                      />
                    </label>
                  </div>
                </div>
              ))}
            </div>

            <div className="modal-footer">
              <button type="button" className="btn-subtle" disabled={busy} onClick={closeForm}>
                {t("dialog-cancel")}
              </button>
              <button
                type="submit"
                className="btn-primary"
                disabled={busy}
                aria-busy={busy || undefined}
                data-testid="sub-modal-submit-btn"
              >
                {t("dialog-save")}
              </button>
            </div>
          </LedgerWriteForm>
        </div>
      )}
    </section>
  );
});
