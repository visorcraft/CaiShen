import { memo, useMemo } from "react";
import { useI18n } from "@/i18n/I18nProvider";
import { computeUtilizationDecimalString } from "@/i18n/format";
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
}

/**
 * Sums reporting-currency converted balances of open credit cards (NEVER native
 * `balance_minor`) so multi-currency utilization matches `footer.credit_limit_total_minor`.
 */
function sumOpenCardConvertedBalancesMinor(rows: AccountRowDto[]): string | null {
  let total = 0n;
  let sawAny = false;
  for (const row of rows) {
    if (
      row.kind === "credit_card" &&
      !row.closed_on &&
      row.converted_balance_minor !== null &&
      row.converted_balance_minor !== undefined &&
      row.converted_balance_minor.trim() !== ""
    ) {
      try {
        total += BigInt(row.converted_balance_minor);
        sawAny = true;
      } catch {
        // Ignore malformed string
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

  const summedOpenCardBalance = useMemo(() => sumOpenCardConvertedBalancesMinor(rows), [rows]);
  const openCardBalanceMinor =
    footer.open_card_balance_total_minor !== undefined &&
    footer.open_card_balance_total_minor !== null &&
    (summedOpenCardBalance !== null || footer.open_card_balance_total_minor !== "0")
      ? footer.open_card_balance_total_minor
      : summedOpenCardBalance;
  const aggregateUtilization = useMemo(
    () => computeUtilizationDecimalString(openCardBalanceMinor, footer.credit_limit_total_minor),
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
