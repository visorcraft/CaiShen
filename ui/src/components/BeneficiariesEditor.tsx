// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { memo, useEffect, useMemo, useRef } from "react";
import { useI18n } from "@/i18n/I18nProvider";
import type { PersonDto } from "@/ipc/types";
import { bpsToEditablePercent, formatBpsPercent, parsePercentToBps } from "./formHelpers";
import { useLedgerReadOnly } from "./LedgerWriteControls";
import { useToast } from "./ToastProvider";

export type BeneficiaryTier = "primary" | "contingent";

export type BeneficiaryAllocationStatus = "empty" | "under" | "complete" | "over";

export interface BeneficiaryShareInput {
  readonly percent_bps?: number | null;
  readonly percent?: string | null;
  readonly tier?: BeneficiaryTier | null;
}

export interface BeneficiaryTierTotal {
  readonly tier: BeneficiaryTier;
  readonly count: number;
  readonly allocatedBps: number;
  readonly remainingBps: number;
  readonly excessBps: number;
  readonly status: BeneficiaryAllocationStatus;
}

export interface BeneficiaryTierTotals {
  readonly primary: BeneficiaryTierTotal;
  readonly contingent: BeneficiaryTierTotal;
}

const FULL_ALLOCATION_BPS = 10000;
const MAX_PARSEABLE_BPS = 1_000_000;

function resolveShareBps(entry: BeneficiaryShareInput): number {
  if (typeof entry.percent_bps === "number" && Number.isFinite(entry.percent_bps)) {
    const truncated = Math.trunc(entry.percent_bps);
    return truncated > 0 ? truncated : 0;
  }
  if (typeof entry.percent === "string") {
    const parsed = parsePercentToBps(entry.percent, MAX_PARSEABLE_BPS);
    if (parsed !== null && !Number.isNaN(parsed) && parsed > 0) {
      return parsed;
    }
  }
  return 0;
}

function buildTierTotal(tier: BeneficiaryTier, count: number, allocatedBps: number): BeneficiaryTierTotal {
  const remainingBps = FULL_ALLOCATION_BPS - allocatedBps;
  const excessBps = allocatedBps > FULL_ALLOCATION_BPS ? allocatedBps - FULL_ALLOCATION_BPS : 0;
  let status: BeneficiaryAllocationStatus;
  if (count === 0) {
    status = "empty";
  } else if (allocatedBps === FULL_ALLOCATION_BPS) {
    status = "complete";
  } else if (allocatedBps > FULL_ALLOCATION_BPS) {
    status = "over";
  } else {
    status = "under";
  }
  return {
    tier,
    count,
    allocatedBps,
    remainingBps,
    excessBps,
    status,
  };
}

/**
 * Pure exact-integer basis-point aggregator (`10000` bps = `100%`) for Primary
 * and Contingent beneficiary tiers. Uses zero floating-point arithmetic.
 */
export function computeBeneficiaryTierTotals(
  beneficiaries: readonly BeneficiaryShareInput[],
): BeneficiaryTierTotals {
  let primaryCount = 0;
  let primaryBps = 0;
  let contingentCount = 0;
  let contingentBps = 0;

  for (const entry of beneficiaries) {
    const bps = resolveShareBps(entry);
    if (entry.tier === "contingent") {
      contingentCount += 1;
      contingentBps += bps;
    } else {
      primaryCount += 1;
      primaryBps += bps;
    }
  }

  return {
    primary: buildTierTotal("primary", primaryCount, primaryBps),
    contingent: buildTierTotal("contingent", contingentCount, contingentBps),
  };
}

export interface SavedBeneficiarySummary {
  readonly id: number;
  readonly person_name: string;
  readonly percent_bps?: number | null;
  readonly tier?: BeneficiaryTier;
}

export interface BeneficiaryDraftRow {
  person_id: number;
  percent: string;
  tier?: BeneficiaryTier;
}

export interface BeneficiariesEditorProps {
  /** Human-readable record name used to qualify input aria-labels (e.g. account or carrier name). */
  recordLabel: string;
  savedBeneficiaries: readonly SavedBeneficiarySummary[];
  drafts: readonly BeneficiaryDraftRow[];
  people: readonly PersonDto[];
  busy?: boolean;
  readOnly?: boolean;
  lockEpoch?: number;
  summaryTestId?: string;
  onAdd: () => void;
  onChangePerson: (index: number, personId: number) => void;
  onChangePercent: (index: number, percent: string) => void;
  onRemove: (index: number) => void;
  onSave: () => void;
  onResetDrafts?: () => void;
}

export const BeneficiariesEditor = memo(function BeneficiariesEditor({
  recordLabel,
  savedBeneficiaries,
  drafts,
  people,
  busy = false,
  readOnly: readOnlyProp = false,
  lockEpoch,
  summaryTestId,
  onAdd,
  onChangePerson,
  onChangePercent,
  onRemove,
  onSave,
  onResetDrafts,
}: BeneficiariesEditorProps) {
  const readOnly = useLedgerReadOnly() || readOnlyProp;
  const { t } = useI18n();
  const { pushToast } = useToast();
  const prevLockEpochRef = useRef(lockEpoch);
  const onResetDraftsRef = useRef(onResetDrafts);
  onResetDraftsRef.current = onResetDrafts;

  useEffect(() => {
    if (lockEpoch !== undefined && prevLockEpochRef.current !== lockEpoch) {
      prevLockEpochRef.current = lockEpoch;
      onResetDraftsRef.current?.();
    }
  }, [lockEpoch]);

  const activeShares: readonly BeneficiaryShareInput[] =
    !readOnly && drafts.length > 0 ? drafts : savedBeneficiaries;
  const tierTotals = useMemo(
    () => computeBeneficiaryTierTotals(activeShares),
    [activeShares],
  );
  const populatedTiers = useMemo(
    () =>
      (["primary", "contingent"] as const).filter(
        (tier) => tierTotals[tier].status !== "empty",
      ),
    [tierTotals],
  );
  const showTierLabel = tierTotals.contingent.status !== "empty";

  // Choose the target draft row per tier for the 1-click "Fill remaining" button:
  // prefer the last blank-percentage row in that tier, otherwise the last row in that tier.
  const fillTargetIndexByTier = useMemo(() => {
    const result: Record<BeneficiaryTier, number> = {
      primary: -1,
      contingent: -1,
    };
    if (drafts.length === 0) {
      return result;
    }
    for (const tier of ["primary", "contingent"] as const) {
      const total = tierTotals[tier];
      if (total.remainingBps <= 0 || total.remainingBps >= FULL_ALLOCATION_BPS) {
        continue;
      }
      let lastInTier = -1;
      let lastBlankInTier = -1;
      for (let i = 0; i < drafts.length; i += 1) {
        const row = drafts[i]!;
        const rowTier: BeneficiaryTier = row.tier === "contingent" ? "contingent" : "primary";
        if (rowTier !== tier) continue;
        lastInTier = i;
        if (row.percent.trim() === "") {
          lastBlankInTier = i;
        }
      }
      result[tier] = lastBlankInTier !== -1 ? lastBlankInTier : lastInTier;
    }
    return result;
  }, [drafts, tierTotals]);

  const handleAdd = () => {
    onAdd();
    pushToast({ kind: "info", text: t("ret-beneficiary-added-toast") });
  };

  const handleRemove = (idx: number) => {
    onRemove(idx);
    pushToast({ kind: "info", text: t("ret-beneficiary-removed-toast") });
  };

  return (
    <div className="card-subsection">
      <div className="secret-row">
        <strong>{t("ret-beneficiaries-title")}</strong>
        {!readOnly && (
          <div className="btn-row">
            {people.length > 0 && (
              <button
                type="button"
                className="btn-sm"
                disabled={busy}
                onClick={handleAdd}
              >
                {t("ret-beneficiary-add")}
              </button>
            )}
            <button
              type="button"
              className="btn-primary btn-sm"
              disabled={busy}
              aria-busy={busy || undefined}
              onClick={onSave}
            >
              {t("ret-beneficiaries-save")}
            </button>
          </div>
        )}
      </div>

      {savedBeneficiaries.length > 0 && (
        <div className="chip-group" data-testid={summaryTestId}>
          {savedBeneficiaries.map((b) => (
            <span key={b.id} className="tag-badge mono-num">
              {b.person_name}
              {b.percent_bps != null ? ` (${formatBpsPercent(b.percent_bps)})` : ""}
            </span>
          ))}
        </div>
      )}

      {populatedTiers.length > 0 && (
        <div className="beneficiary-tier-progress-list">
          {populatedTiers.map((tier) => {
            const total = tierTotals[tier];
            const tierName =
              tier === "contingent"
                ? t("ret-beneficiaries-tier-contingent")
                : t("ret-beneficiaries-tier-primary");
            const statusText =
              total.status === "complete"
                ? t("ret-beneficiaries-progress-complete")
                : total.status === "over"
                  ? t("ret-beneficiaries-progress-over", {
                      allocated: formatBpsPercent(total.allocatedBps),
                      excess: formatBpsPercent(total.excessBps),
                    })
                  : t("ret-beneficiaries-progress-under", {
                      allocated: formatBpsPercent(total.allocatedBps),
                      remaining: formatBpsPercent(total.remainingBps),
                    });
            const fillPct =
              total.allocatedBps <= 0
                ? 0
                : Math.min(100, Math.max(1, Math.trunc(total.allocatedBps / 100)));
            const ariaValueNow = Math.min(100, Math.trunc(total.allocatedBps / 100));

            return (
              <div
                key={tier}
                className={`beneficiary-tier-progress beneficiary-tier-progress--${total.status}`}
                role="progressbar"
                aria-label={`${recordLabel} ${tierName} ${t("ret-beneficiaries-title")}`}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={ariaValueNow}
                aria-valuetext={statusText}
                data-testid={`beneficiary-tier-progress-${tier}`}
                data-status={total.status}
              >
                <div className="beneficiary-tier-progress-header">
                  {showTierLabel && (
                    <span className="beneficiary-tier-progress-tier">{tierName}</span>
                  )}
                  <span className="beneficiary-tier-progress-text mono-num">{statusText}</span>
                </div>
                <div className="beneficiary-tier-progress-track" aria-hidden="true">
                  <div
                    className={`beneficiary-tier-progress-fill beneficiary-tier-progress-fill--${total.status}`}
                    style={{ width: `${fillPct}%` }}
                  />
                </div>
              </div>
            );
          })}
        </div>
      )}

      {(readOnly ? savedBeneficiaries : drafts).length === 0 ? (
        <div className="field-hint">{t("ret-beneficiaries-empty")}</div>
      ) : (
        !readOnly && drafts.map((bd, idx) => {
          const rowTier: BeneficiaryTier = bd.tier === "contingent" ? "contingent" : "primary";
          const showFillBtn = fillTargetIndexByTier[rowTier] === idx;
          const remainingBps = tierTotals[rowTier].remainingBps;

          return (
            <div key={idx} className="quotes-form-inline">
              <select
                aria-label={`${recordLabel} ${t("ret-beneficiary-person")} ${idx + 1}`}
                value={bd.person_id}
                disabled={busy}
                onChange={(e) => onChangePerson(idx, Number(e.target.value))}
              >
                {people.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.preferred_name}
                  </option>
                ))}
              </select>
              <input
                type="text"
                className="mono-num"
                style={{ width: "86px" }}
                aria-label={`${recordLabel} ${t("ret-beneficiary-percent")} ${idx + 1}`}
                placeholder="50"
                value={bd.percent}
                disabled={busy}
                onChange={(e) => onChangePercent(idx, e.target.value)}
              />
              {showFillBtn && remainingBps > 0 && remainingBps < FULL_ALLOCATION_BPS && (
                <button
                  type="button"
                  className="btn-sm beneficiary-fill-remaining-btn"
                  data-testid={
                    rowTier === "primary"
                      ? "beneficiary-fill-remaining-btn"
                      : "beneficiary-fill-remaining-btn-contingent"
                  }
                  disabled={busy}
                  onClick={() => {
                    const currentBps = resolveShareBps(bd);
                    onChangePercent(idx, bpsToEditablePercent(currentBps + remainingBps));
                  }}
                >
                  {t("ret-beneficiary-fill-remaining", {
                    remaining: formatBpsPercent(remainingBps),
                  })}
                </button>
              )}
              <button
                type="button"
                className="btn-sm btn-danger"
                disabled={busy}
                onClick={() => handleRemove(idx)}
              >
                {t("ret-beneficiary-remove")}
              </button>
            </div>
          );
        })
      )}
    </div>
  );
});
