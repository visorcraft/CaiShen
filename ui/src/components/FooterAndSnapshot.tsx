import { memo, useMemo, useState } from "react";
import { useI18n } from "@/i18n/I18nProvider";
import { computeUtilizationDecimalString, parseStrictBigInt } from "@/i18n/format";
import type { AccountRowDto, FooterDto, SnapshotDto } from "@/ipc/types";
import { localizeSnapshotBucket, StalenessShapeIcon } from "./StalenessBadge";
import { MaskedMoneyValue, MaskedPercentValue } from "./MaskedValue";

export interface StalenessDistribution {
  fresh: number;
  aging: number;
  stale: number;
  unknown: number;
  total: number;
  needsAttention: number;
  freshPct: number;
  agingPct: number;
  stalePct: number;
  unknownPct: number;
}

/**
 * Pure helper computing exact counts and largest-remainder integer percentages
 * across fresh, aging, stale, and unknown account rows.
 */
export function computeStalenessDistribution(
  rows: readonly AccountRowDto[],
): StalenessDistribution {
  let fresh = 0;
  let aging = 0;
  let stale = 0;
  let unknown = 0;

  for (const row of rows) {
    switch (row.staleness) {
      case "fresh":
        fresh += 1;
        break;
      case "aging":
        aging += 1;
        break;
      case "stale":
        stale += 1;
        break;
      default:
        unknown += 1;
        break;
    }
  }

  const total = rows.length;
  const needsAttention = stale + unknown;

  if (total === 0) {
    return {
      fresh: 0,
      aging: 0,
      stale: 0,
      unknown: 0,
      total: 0,
      needsAttention: 0,
      freshPct: 0,
      agingPct: 0,
      stalePct: 0,
      unknownPct: 0,
    };
  }

  const counts = [fresh, aging, stale, unknown];
  const floors = counts.map((c) => Math.floor((c * 100) / total));
  const remainders = counts.map((c, idx) => ({
    idx,
    rem: (c * 100) % total,
  }));
  let remaining = 100 - (floors[0]! + floors[1]! + floors[2]! + floors[3]!);
  remainders.sort((a, b) => b.rem - a.rem || a.idx - b.idx);
  for (let i = 0; i < remaining; i += 1) {
    const target = remainders[i];
    if (target) {
      floors[target.idx] = floors[target.idx]! + 1;
    }
  }

  return {
    fresh,
    aging,
    stale,
    unknown,
    total,
    needsAttention,
    freshPct: floors[0]!,
    agingPct: floors[1]!,
    stalePct: floors[2]!,
    unknownPct: floors[3]!,
  };
}

export interface FooterAndSnapshotProps {
  footer: FooterDto;
  snapshot?: SnapshotDto | null;
  rows: AccountRowDto[];
  reportingCurrency: string;
  reportingScale: number;
  isFiltered: boolean;
  activePersonName?: string | null;
  showCardTotals?: boolean;
  today?: string | null;
  maskAmounts?: boolean;
  onOpenNeedsReview?: () => void;
  defaultCollapsed?: boolean;
  collapsed?: boolean;
  onCollapsedChange?: (next: boolean) => void;
}

/**
 * Sums reporting-currency converted balances of open credit cards with a strictly
 * positive credit limit (NEVER native `balance_minor` and NEVER charge cards without
 * a credit limit) so aggregate utilization matches `footer.credit_limit_total_minor`.
 */
function sumOpenCardConvertedBalancesMinor(
  rows: AccountRowDto[],
  today?: string | null,
): string | null {
  let total = 0n;
  let sawAny = false;
  for (const row of rows) {
    const isClosed = Boolean(row.closed_on && (!today || row.closed_on <= today));
    const limit =
      row.credit_limit_minor != null ? parseStrictBigInt(row.credit_limit_minor) : null;
    if (
      row.kind === "credit_card" &&
      !isClosed &&
      limit !== null &&
      limit > 0n &&
      row.converted_balance_minor !== null &&
      row.converted_balance_minor !== undefined
    ) {
      const parsed = parseStrictBigInt(row.converted_balance_minor);
      if (parsed !== null) {
        total += parsed;
        sawAny = true;
      }
    }
  }
  return sawAny ? total.toString() : null;
}

export interface SnapshotSummaryBarProps {
  snapshot?: SnapshotDto | null;
  reportingCurrency: string;
  reportingScale: number;
  maskAmounts?: boolean;
}

export const SnapshotSummaryBar = memo(function SnapshotSummaryBar({
  snapshot,
  reportingCurrency,
  reportingScale,
  maskAmounts = false,
}: SnapshotSummaryBarProps) {
  const { t, formatDate } = useI18n();

  return (
    <div className="snapshot-bar" data-testid="snapshot-summary">
      {snapshot ? (
        <>
          <div className="snapshot-meta">
            <strong>{t("snapshot-title")}</strong>
            <span className="field-hint">
              {t("snapshot-as-of", { date: formatDate(snapshot.as_of) })}
            </span>
            <span className="mono-num snapshot-total-value" data-testid="snapshot-total">
              {t("snapshot-total")}:{" "}
              <MaskedMoneyValue
                valueMinor={snapshot.total_minor}
                currency={reportingCurrency}
                scale={reportingScale}
                maskAmounts={maskAmounts}
              />
            </span>
            {snapshot.gaps.length > 0 && (
              <span className="status-badge status-badge--unknown" data-testid="snapshot-gaps">
                {t("snapshot-gaps", { count: snapshot.gaps.length })}
              </span>
            )}
          </div>
          <div className="snapshot-buckets">
            {snapshot.buckets.map((b) => (
              <span key={b.bucket} className="mono-num">
                {localizeSnapshotBucket(b.bucket, t)}:{" "}
                <MaskedMoneyValue
                  valueMinor={b.total_minor}
                  currency={reportingCurrency}
                  scale={reportingScale}
                  maskAmounts={maskAmounts}
                />
              </span>
            ))}
          </div>
        </>
      ) : (
        <span className="field-hint">{t("snapshot-none")}</span>
      )}
    </div>
  );
});

export const FooterAndSnapshot = memo(function FooterAndSnapshot({
  footer,
  snapshot,
  rows,
  reportingCurrency,
  reportingScale,
  isFiltered,
  activePersonName,
  showCardTotals = false,
  today = null,
  maskAmounts = false,
  onOpenNeedsReview,
  defaultCollapsed,
  collapsed: collapsedProp,
  onCollapsedChange,
}: FooterAndSnapshotProps) {
  const { t, formatPercent } = useI18n();
  const isToggleable =
    defaultCollapsed !== undefined || collapsedProp !== undefined || onCollapsedChange !== undefined;
  const [uncontrolledCollapsed, setUncontrolledCollapsed] = useState(defaultCollapsed ?? false);
  const collapsed = collapsedProp ?? uncontrolledCollapsed;
  const handleToggleCollapsed = () => {
    const next = !collapsed;
    if (collapsedProp === undefined) {
      setUncontrolledCollapsed(next);
    }
    onCollapsedChange?.(next);
  };

  const stalenessDist = useMemo(() => computeStalenessDistribution(rows), [rows]);

  const hasCardData = useMemo(
    () =>
      showCardTotals ||
      footer.credit_limit_total_minor !== "0" ||
      footer.pending_total_minor !== "0" ||
      footer.annual_fee_total_minor !== "0" ||
      rows.some((r) => r.kind === "credit_card"),
    [
      showCardTotals,
      footer.credit_limit_total_minor,
      footer.pending_total_minor,
      footer.annual_fee_total_minor,
      rows,
    ],
  );

  const summedOpenCardBalance = useMemo(
    () => sumOpenCardConvertedBalancesMinor(rows, today),
    [rows, today],
  );
  const openCardBalanceMinor =
    footer.open_card_balance_total_minor !== undefined &&
    footer.open_card_balance_total_minor !== null &&
    (summedOpenCardBalance !== null || footer.open_card_balance_total_minor !== "0")
      ? footer.open_card_balance_total_minor
      : summedOpenCardBalance;
  const aggregateUtilization = useMemo(
    () => computeUtilizationDecimalString(openCardBalanceMinor, footer.credit_limit_total_minor, 3),
    [openCardBalanceMinor, footer.credit_limit_total_minor],
  );

  const rowCount = isToggleable && (
    <span className="mono-num" data-testid="register-row-count">
      {t("register-row-count", { count: rows.length })}
    </span>
  );
  const visibleTotal = (
    <div className="metric-item" data-testid="footer-visible-total">
      <span className="metric-label">{t("footer-visible-total")}</span>
      <MaskedMoneyValue
        valueMinor={footer.visible_total_minor}
        currency={reportingCurrency}
        scale={reportingScale}
        maskAmounts={maskAmounts}
        className="metric-value"
      />
    </div>
  );
  const toggleLabel = collapsed ? t("footer-expand-summary") : t("footer-collapse-summary");
  const toggle = isToggleable && (
    <button
      type="button"
      className="btn-sm footer-summary-toggle"
      aria-expanded={!collapsed}
      aria-label={toggleLabel}
      title={toggleLabel}
      onClick={handleToggleCollapsed}
    >
      <span aria-hidden="true">{collapsed ? "⌃" : "⌄"}</span>
    </button>
  );

  return (
    <section
      className={collapsed ? "footer-strip footer-strip--compact" : "footer-strip"}
      aria-label={t("footer-visible-total")}
      data-testid="ledger-footer"
    >
      {toggle}
      {collapsed ? (
        <div className="footer-summary-line">
          {rowCount}
          {visibleTotal}
          <div className="metric-item">
            <span className="metric-label">{t("snapshot-title")}</span>
            <MaskedMoneyValue
              valueMinor={snapshot?.total_minor ?? null}
              currency={reportingCurrency}
              scale={reportingScale}
              maskAmounts={maskAmounts}
              className="metric-value"
              testId="snapshot-total"
            />
          </div>
          {footer.visible_excluded_count > 0 && (
            <span className="status-badge status-badge--unknown mono-num" data-testid="footer-compact-excluded">
              {t("footer-excluded", { count: footer.visible_excluded_count })}
            </span>
          )}
          {stalenessDist.stale > 0 && (
            <span className="status-badge status-badge--stale mono-num" data-testid="footer-compact-stale">
              {t("footer-staleness-stale-count", { count: stalenessDist.stale })}
            </span>
          )}
          {stalenessDist.unknown > 0 && (
            <span className="status-badge status-badge--unknown mono-num" data-testid="footer-compact-unknown">
              {t("footer-staleness-unknown-count", { count: stalenessDist.unknown })}
            </span>
          )}
          {onOpenNeedsReview && stalenessDist.needsAttention > 0 && (
            <button
              type="button"
              className="footer-review-gap-btn"
              data-testid="footer-compact-review-btn"
              onClick={onOpenNeedsReview}
            >
              {t("footer-review-gaps-btn", { count: stalenessDist.needsAttention })}
            </button>
          )}
        </div>
      ) : (
        <>
          <div className={isToggleable ? "footer-metrics footer-metrics--toggleable" : "footer-metrics"}>
            {rowCount}
            {visibleTotal}

            {isFiltered && (
              <div className="metric-item" data-testid="footer-household-total">
                <span className="metric-label">{t("footer-household-total")}</span>
                <MaskedMoneyValue
                  valueMinor={footer.household_total_minor}
                  currency={reportingCurrency}
                  scale={reportingScale}
                  maskAmounts={maskAmounts}
                  className="metric-value"
                />
              </div>
            )}

            {activePersonName && footer.person_share_minor !== null && footer.person_share_minor !== undefined && (
              <div className="metric-item" data-testid="footer-person-share">
                <span className="metric-label">
                  {t("footer-person-share", { person: activePersonName })}
                </span>
                <MaskedMoneyValue
                  valueMinor={footer.person_share_minor}
                  currency={reportingCurrency}
                  scale={reportingScale}
                  maskAmounts={maskAmounts}
                  className="metric-value"
                />
              </div>
            )}

            <div className="metric-item" data-testid="footer-excluded-count">
              <span className="metric-label">
                {t("footer-excluded", { count: footer.visible_excluded_count })}
              </span>
              <span className="metric-value">{footer.visible_excluded_count}</span>
            </div>

            {hasCardData && (
              <>
                <div className="metric-item" data-testid="footer-card-limit">
                  <span className="metric-label">{t("footer-card-limit")}</span>
                  <MaskedMoneyValue
                    valueMinor={footer.credit_limit_total_minor}
                    currency={reportingCurrency}
                    scale={reportingScale}
                    maskAmounts={maskAmounts}
                    className="metric-value"
                  />
                </div>
                <div className="metric-item" data-testid="footer-card-pending">
                  <span className="metric-label">{t("footer-card-pending")}</span>
                  <MaskedMoneyValue
                    valueMinor={footer.pending_total_minor}
                    currency={reportingCurrency}
                    scale={reportingScale}
                    maskAmounts={maskAmounts}
                    className="metric-value"
                  />
                </div>
                <div className="metric-item" data-testid="footer-card-annual-fee">
                  <span className="metric-label">{t("footer-card-annual-fee")}</span>
                  <MaskedMoneyValue
                    valueMinor={footer.annual_fee_total_minor}
                    currency={reportingCurrency}
                    scale={reportingScale}
                    maskAmounts={maskAmounts}
                    className="metric-value"
                  />
                </div>
                <div className="metric-item" data-testid="footer-card-utilization">
                  <span className="metric-label">{t("footer-card-utilization")}</span>
                  <MaskedPercentValue
                    value={formatPercent(aggregateUtilization)}
                    maskAmounts={maskAmounts && aggregateUtilization !== null}
                    className="metric-value"
                  />
                </div>
              </>
            )}
          </div>

          {stalenessDist.total > 0 && (
            <div
              className="footer-staleness-wrap"
              data-testid="footer-staleness-bar"
              aria-label={t("footer-staleness-aria")}
            >
              <div className="footer-staleness-track" aria-hidden="true">
                {stalenessDist.fresh > 0 && (
                  <span
                    className="footer-stale-seg footer-stale-seg--fresh"
                    style={{ width: `${stalenessDist.freshPct}%` }}
                    data-count={stalenessDist.fresh}
                    data-pct={stalenessDist.freshPct}
                  />
                )}
                {stalenessDist.aging > 0 && (
                  <span
                    className="footer-stale-seg footer-stale-seg--aging"
                    style={{ width: `${stalenessDist.agingPct}%` }}
                    data-count={stalenessDist.aging}
                    data-pct={stalenessDist.agingPct}
                  />
                )}
                {stalenessDist.stale > 0 && (
                  <span
                    className="footer-stale-seg footer-stale-seg--stale"
                    style={{ width: `${stalenessDist.stalePct}%` }}
                    data-count={stalenessDist.stale}
                    data-pct={stalenessDist.stalePct}
                  />
                )}
                {stalenessDist.unknown > 0 && (
                  <span
                    className="footer-stale-seg footer-stale-seg--unknown"
                    style={{ width: `${stalenessDist.unknownPct}%` }}
                    data-count={stalenessDist.unknown}
                    data-pct={stalenessDist.unknownPct}
                  />
                )}
              </div>
              <div className="footer-staleness-legend">
                <span
                  className={`footer-stale-legend-item mono-num${stalenessDist.fresh === 0 ? " footer-stale-legend-item--zero" : ""}`}
                >
                  <span className="footer-stale-dot footer-stale-dot--fresh" aria-hidden="true">
                    <StalenessShapeIcon code="fresh" size={9} />
                  </span>
                  {t("footer-staleness-fresh-count", { count: stalenessDist.fresh })}
                </span>
                <span
                  className={`footer-stale-legend-item mono-num${stalenessDist.aging === 0 ? " footer-stale-legend-item--zero" : ""}`}
                >
                  <span className="footer-stale-dot footer-stale-dot--aging" aria-hidden="true">
                    <StalenessShapeIcon code="aging" size={9} />
                  </span>
                  {t("footer-staleness-aging-count", { count: stalenessDist.aging })}
                </span>
                <span
                  className={`footer-stale-legend-item mono-num${stalenessDist.stale === 0 ? " footer-stale-legend-item--zero" : ""}`}
                >
                  <span className="footer-stale-dot footer-stale-dot--stale" aria-hidden="true">
                    <StalenessShapeIcon code="stale" size={9} />
                  </span>
                  {t("footer-staleness-stale-count", { count: stalenessDist.stale })}
                </span>
                <span
                  className={`footer-stale-legend-item mono-num${stalenessDist.unknown === 0 ? " footer-stale-legend-item--zero" : ""}`}
                >
                  <span className="footer-stale-dot footer-stale-dot--unknown" aria-hidden="true">
                    <StalenessShapeIcon code="unknown" size={9} />
                  </span>
                  {t("footer-staleness-unknown-count", { count: stalenessDist.unknown })}
                </span>
                {onOpenNeedsReview && stalenessDist.needsAttention > 0 && (
                  <button
                    type="button"
                    className="footer-review-gap-btn"
                    data-testid="footer-review-gap-btn"
                    onClick={onOpenNeedsReview}
                  >
                    {t("footer-review-gaps-btn", { count: stalenessDist.needsAttention })}
                  </button>
                )}
              </div>
            </div>
          )}

          <SnapshotSummaryBar
            snapshot={snapshot}
            reportingCurrency={reportingCurrency}
            reportingScale={reportingScale}
            maskAmounts={maskAmounts}
          />
        </>
      )}
    </section>
  );
});
