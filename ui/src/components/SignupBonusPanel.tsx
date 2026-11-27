import { memo, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { useI18n } from "@/i18n/I18nProvider";
import {
  defaultCurrencyScale,
  formatInteger,
  minorUnitsToEditableString,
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
import type { BannerMessage } from "./StatusBanner";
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

export interface SignupBonusPanelProps {
  client: CaiShenClient;
  account: AccountRowDto;
  bonuses: readonly SignupBonusViewDto[];
  today: string;
  onDataUpdated: () => Promise<void>;
  onLockedError: () => void;
  onBanner?: (banner: BannerMessage | null) => void;
}

export const SignupBonusPanel = memo(function SignupBonusPanel({
  client,
  account,
  bonuses,
  today,
  onDataUpdated,
  onLockedError,
  onBanner,
}: SignupBonusPanelProps) {
  const { locale, t, formatMoney, formatDate, formatError } = useI18n();
  const scale = account.currency_scale ?? defaultCurrencyScale(account.currency);
  const accountBonuses = useMemo(
    () => bonuses.filter((b) => b.account_id === account.id),
    [bonuses, account.id],
  );

  const [modalOpen, setModalOpen] = useState(false);
  const [modalDraft, setModalDraft] = useState<BonusModalDraft>(() =>
    makeDefaultModalDraft(account, today),
  );
  const [modalError, setModalError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [reqAmountDrafts, setReqAmountDrafts] = useState<Record<number, string>>({});
  const [reqCountDrafts, setReqCountDrafts] = useState<Record<number, string>>({});
  const dialogRef = useRef<HTMLDivElement | null>(null);

  const { handleError } = useScreenActions({
    client,
    onLockedError,
    onBanner,
  });

  useDialogA11y({
    open: modalOpen,
    containerRef: dialogRef,
    onClose: () => setModalOpen(false),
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
    setModalDraft(makeDefaultModalDraft(account, today));
    setModalOpen(true);
  };

  const openEditModal = (bonus: SignupBonusViewDto) => {
    setModalError(null);
    setModalDraft(bonusToModalDraft(bonus, scale));
    setModalOpen(true);
  };

  const applyPreset = (preset: "card-cash" | "card-points" | "bank-multi" | "brokerage") => {
    setModalError(null);
    if (preset === "card-cash") {
      setModalDraft((prev) => ({
        ...prev,
        title: `${account.name} Cash Bonus`,
        window_days: "90",
        deadline_on: "",
        reward_kind: "cash",
        reward_cash: "500",
        reward_points: "",
        reward_unit: "",
        requirements: [
          {
            ...makeEmptyReq("spend"),
            label: "Qualifying card spend",
            target_amount: "4000",
            window_days: "90",
            original_window_days: "90",
          },
        ],
      }));
    } else if (preset === "card-points") {
      setModalDraft((prev) => ({
        ...prev,
        title: `${account.name} Points Bonus`,
        window_days: "90",
        deadline_on: "",
        reward_kind: "points",
        reward_cash: "",
        reward_points: "75000",
        reward_unit: "points",
        requirements: [
          {
            ...makeEmptyReq("spend"),
            label: "Minimum spend",
            target_amount: "4000",
            window_days: "90",
            original_window_days: "90",
          },
        ],
      }));
    } else if (preset === "bank-multi") {
      setModalDraft((prev) => ({
        ...prev,
        title: `${account.name} Welcome Bonus`,
        window_days: "90",
        deadline_on: "",
        reward_kind: "cash",
        reward_cash: "500",
        reward_points: "",
        reward_unit: "",
        requirements: [
          {
            ...makeEmptyReq("debit_transactions"),
            label: "20 debit card uses in 60 days",
            target_count: "20",
            unit_label: "debit uses",
            window_days: "60",
            original_window_days: "60",
          },
          {
            ...makeEmptyReq("direct_deposit"),
            label: "Qualifying direct deposits in 90 days",
            target_amount: "5000",
            window_days: "90",
            original_window_days: "90",
          },
        ],
      }));
    } else {
      setModalDraft((prev) => ({
        ...prev,
        title: `${account.name} Funding Bonus`,
        window_days: "90",
        deadline_on: "",
        reward_kind: "cash",
        reward_cash: "500",
        reward_points: "",
        reward_unit: "",
        requirements: [
          {
            ...makeEmptyReq("deposit_amount"),
            label: "Net new deposit within 30 days",
            target_amount: "25000",
            window_days: "30",
            original_window_days: "30",
          },
          {
            ...makeEmptyReq("hold_balance"),
            label: "Maintain balance for 90 days",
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
        setModalOpen(false);
        await onDataUpdated();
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

        const keptIds = new Set(parsedReqs.map((r) => r.id).filter((id): id is number => id != null));
        for (const origId of modalDraft.originalReqIds) {
          if (!keptIds.has(origId)) {
            await client.deleteSignupBonusRequirement(origId);
          }
        }
        for (const r of parsedReqs) {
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
        setModalOpen(false);
        await onDataUpdated();
        onBanner?.({ kind: "success", text: t("sub-saved-updated", { title }) });
      }
    } catch (err) {
      handleError(err);
    } finally {
      setBusy(false);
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
    let amountMinor: string | null = null;
    if (req.target_amount_minor != null) {
      try {
        const parsed = parseOptionalMoneyMinor(reqAmountDrafts[req.id] ?? "", scale, locale);
        amountMinor = parsed ?? "0";
      } catch {
        onBanner?.({ kind: "error", text: formatError("invalid_money") });
        return;
      }
    }
    let countVal: number | null = null;
    if (req.target_count != null) {
      const parsedCount = parseOptionalInt(reqCountDrafts[req.id] ?? "0", 0, 1000000);
      if (parsedCount === "INVALID") {
        onBanner?.({ kind: "error", text: formatError("invalid_constraint") });
        return;
      }
      countVal = parsedCount ?? 0;
    }

    setBusy(true);
    onBanner?.(null);
    try {
      await client.updateSignupBonusRequirementProgress(req.id, {
        current_amount_minor: amountMinor,
        current_count: countVal,
      });
      await onDataUpdated();
      onBanner?.({ kind: "success", text: t("sub-progress-saved") });
    } catch (err) {
      handleError(err);
    } finally {
      setBusy(false);
    }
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
    setBusy(true);
    onBanner?.(null);
    try {
      await client.deleteSignupBonus(bonusId);
      await onDataUpdated();
      onBanner?.({ kind: "success", text: t("sub-saved-deleted") });
    } catch (err) {
      handleError(err);
    } finally {
      setBusy(false);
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
        <button
          type="button"
          className="btn-sm"
          disabled={busy}
          data-testid={`sub-add-btn-${account.id}`}
          onClick={openAddModal}
        >
          {t("sub-add-btn")}
        </button>
      </div>

      {accountBonuses.length === 0 ? (
        <div className="field-hint">{t("sub-empty")}</div>
      ) : (
        <div className="sub-bonus-list">
          {accountBonuses.map((bonus) => {
            const rewardSummary = formatRewardSummary(bonus);
            return (
              <div
                key={bonus.id}
                className="sub-bonus-card"
                data-testid={`sub-bonus-card-${bonus.id}`}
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
                      <span
                        className="tag-badge mono-num"
                        data-testid={`sub-bonus-reward-${bonus.id}`}
                      >
                        {rewardSummary}
                      </span>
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
                      <button
                        type="button"
                        className="btn-sm btn-primary"
                        disabled={busy}
                        data-testid={`sub-mark-posted-${bonus.id}`}
                        onClick={() => void handleMarkPosted(bonus)}
                      >
                        {t("sub-mark-posted")}
                      </button>
                    )}
                    <button
                      type="button"
                      className="btn-sm"
                      disabled={busy}
                      data-testid={`sub-edit-btn-${bonus.id}`}
                      onClick={() => openEditModal(bonus)}
                    >
                      {t("sub-edit-bonus")}
                    </button>
                    <button
                      type="button"
                      className="btn-sm btn-danger"
                      disabled={busy}
                      data-testid={`sub-delete-btn-${bonus.id}`}
                      onClick={() => void handleDeleteBonus(bonus.id)}
                    >
                      {t("sub-delete-bonus")}
                    </button>
                  </div>
                </div>

                {bonus.notes && (
                  <div className="field-hint" data-testid={`sub-bonus-notes-${bonus.id}`}>
                    {bonus.notes}
                  </div>
                )}

                {bonus.requirements.length > 0 && (
                  <div className="sub-req-list">
                    {bonus.requirements.map((req) => {
                      const pct = Math.max(0, Math.min(100, Math.floor(req.progress_bps / 100)));
                      const reqCurr = req.currency_code || account.currency;
                      const reqScale =
                        reqCurr === account.currency ? scale : defaultCurrencyScale(reqCurr);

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
                                <span
                                  className="mono-num text-strong"
                                  data-testid={`sub-req-amount-summary-${req.id}`}
                                >
                                  {t("sub-progress-amount", {
                                    current: formatMoney(req.current_amount_minor, reqCurr, reqScale),
                                    target: formatMoney(req.target_amount_minor, reqCurr, reqScale),
                                  })}
                                </span>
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
                              className="sub-progress-track"
                              role="progressbar"
                              aria-valuenow={pct}
                              aria-valuemin={0}
                              aria-valuemax={100}
                              aria-label={req.label || localizeReqKind(req.kind)}
                            >
                              <div
                                className={`sub-progress-fill ${req.satisfied ? "sub-progress-fill--done" : ""}`}
                                style={{ width: `${pct}%` }}
                              />
                            </div>
                            <span
                              className="mono-num field-hint"
                              data-testid={`sub-req-pct-${req.id}`}
                            >
                              {pct}%
                            </span>
                          </div>

                          <div className="sub-req-controls">
                            {req.target_count != null && (
                              <>
                                <button
                                  type="button"
                                  className="btn-sm"
                                  disabled={busy}
                                  data-testid={`sub-req-inc-${req.id}`}
                                  onClick={() => void handleIncrementReq(req)}
                                >
                                  {t("sub-increment-one")}
                                </button>
                                <input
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
                            {req.target_amount_minor != null && (
                              <input
                                type="text"
                                className="mono-num"
                                style={{ width: "112px" }}
                                aria-label={`${req.label || localizeReqKind(req.kind)} ${t("sub-current-amount-label")}`}
                                data-testid={`sub-req-amount-input-${req.id}`}
                                value={
                                  reqAmountDrafts[req.id] ??
                                  minorUnitsToEditableString(req.current_amount_minor, reqScale)
                                }
                                disabled={busy}
                                onChange={(e) =>
                                  setReqAmountDrafts((prev) => ({
                                    ...prev,
                                    [req.id]: e.target.value,
                                  }))
                                }
                              />
                            )}
                            {(req.target_amount_minor != null || req.target_count != null) && (
                              <button
                                type="button"
                                className="btn-sm btn-primary"
                                disabled={busy}
                                data-testid={`sub-req-save-${req.id}`}
                                onClick={() => void handleSaveReqProgress(req)}
                              >
                                {t("sub-save-progress")}
                              </button>
                            )}
                            <label className="checkbox-row">
                              <input
                                type="checkbox"
                                checked={req.satisfied}
                                disabled={busy}
                                data-testid={`sub-req-complete-${req.id}`}
                                onChange={(e) => void handleToggleReqComplete(req, e.target.checked)}
                              />
                              <span>{t("sub-completed-label")}</span>
                            </label>
                          </div>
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
          ref={dialogRef}
          tabIndex={-1}
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby={`sub-modal-title-${account.id}`}
          data-testid={`sub-modal-${account.id}`}
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              setModalOpen(false);
            }
          }}
        >
          <form
            className="modal-card modal-card--wide"
            onSubmit={(e) => void handleSubmitModal(e)}
          >
            <div className="modal-header">
              <h2 id={`sub-modal-title-${account.id}`}>
                {modalDraft.editingId === null
                  ? t("sub-modal-add-title")
                  : t("sub-modal-edit-title")}
              </h2>
              <button type="button" className="btn-sm" onClick={() => setModalOpen(false)}>
                {t("dialog-cancel")}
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

            {modalError && (
              <div className="banner banner--error" role="alert">
                <span>{modalError}</span>
              </div>
            )}

            <div className="form-grid-2">
              <label className="field">
                <span className="field-label">{t("sub-field-title")}</span>
                <input
                  type="text"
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

              <label className="field">
                <span className="field-label">{t("sub-field-started-on")}</span>
                <input
                  type="text"
                  required
                  placeholder="YYYY-MM-DD"
                  value={modalDraft.started_on}
                  onChange={(e) => setModalDraft((p) => ({ ...p, started_on: e.target.value }))}
                />
              </label>

              <label className="field">
                <span className="field-label">{t("sub-field-window-days")}</span>
                <input
                  type="number"
                  min={1}
                  value={modalDraft.window_days}
                  onChange={(e) => setModalDraft((p) => ({ ...p, window_days: e.target.value }))}
                />
              </label>

              <label className="field">
                <span className="field-label">{t("sub-field-deadline-on")}</span>
                <input
                  type="text"
                  placeholder="YYYY-MM-DD"
                  value={modalDraft.deadline_on}
                  onChange={(e) => setModalDraft((p) => ({ ...p, deadline_on: e.target.value }))}
                />
              </label>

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
                <button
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
                </button>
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
              <button type="button" onClick={() => setModalOpen(false)}>
                {t("dialog-cancel")}
              </button>
              <button
                type="submit"
                className="btn-primary"
                disabled={busy}
                data-testid="sub-modal-submit-btn"
              >
                {t("dialog-save")}
              </button>
            </div>
          </form>
        </div>
      )}
    </section>
  );
});
