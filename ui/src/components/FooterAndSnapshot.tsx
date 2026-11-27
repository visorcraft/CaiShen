import { memo, useMemo } from "react";
import { useI18n } from "@/i18n/I18nProvider";
import { computeUtilizationDecimalString, parseStrictBigInt } from "@/i18n/format";
import type { AccountRowDto, FooterDto, SnapshotDto } from "@/ipc/types";
import { localizeSnapshotBucket } from "./StalenessBadge";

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
}

export const SnapshotSummaryBar = memo(function SnapshotSummaryBar({
  snapshot,
  reportingCurrency,
  reportingScale,
}: SnapshotSummaryBarProps) {
  const { t, formatMoney, formatDate } = useI18n();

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
              {formatMoney(snapshot.total_minor, reportingCurrency, reportingScale)}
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
                {formatMoney(b.total_minor, reportingCurrency, reportingScale)}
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
}: FooterAndSnapshotProps) {
  const { t, formatMoney, formatPercent } = useI18n();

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

  return (
    <section className="footer-strip" aria-label={t("footer-visible-total")} data-testid="ledger-footer">
      <div className="footer-metrics">
        <div className="metric-item" data-testid="footer-visible-total">
          <span className="metric-label">{t("footer-visible-total")}</span>
          <span className="metric-value">
            {formatMoney(footer.visible_total_minor, reportingCurrency, reportingScale)}
          </span>
        </div>

        {isFiltered && (
          <div className="metric-item" data-testid="footer-household-total">
            <span className="metric-label">{t("footer-household-total")}</span>
            <span className="metric-value">
              {formatMoney(footer.household_total_minor, reportingCurrency, reportingScale)}
            </span>
          </div>
        )}

        {activePersonName && footer.person_share_minor !== null && footer.person_share_minor !== undefined && (
          <div className="metric-item" data-testid="footer-person-share">
            <span className="metric-label">
              {t("footer-person-share", { person: activePersonName })}
            </span>
            <span className="metric-value">
              {formatMoney(footer.person_share_minor, reportingCurrency, reportingScale)}
            </span>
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
              <span className="metric-value">
                {formatMoney(footer.credit_limit_total_minor, reportingCurrency, reportingScale)}
              </span>
            </div>
            <div className="metric-item" data-testid="footer-card-pending">
              <span className="metric-label">{t("footer-card-pending")}</span>
              <span className="metric-value">
                {formatMoney(footer.pending_total_minor, reportingCurrency, reportingScale)}
              </span>
            </div>
            <div className="metric-item" data-testid="footer-card-annual-fee">
              <span className="metric-label">{t("footer-card-annual-fee")}</span>
              <span className="metric-value">
                {formatMoney(footer.annual_fee_total_minor, reportingCurrency, reportingScale)}
              </span>
            </div>
            <div className="metric-item" data-testid="footer-card-utilization">
              <span className="metric-label">{t("footer-card-utilization")}</span>
              <span className="metric-value">{formatPercent(aggregateUtilization)}</span>
            </div>
          </>
        )}
      </div>

      <SnapshotSummaryBar
        snapshot={snapshot}
        reportingCurrency={reportingCurrency}
        reportingScale={reportingScale}
      />
    </section>
  );
});
