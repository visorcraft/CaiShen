import { memo, useEffect, useMemo, useRef, useState, type CSSProperties, type FormEvent } from "react";
import { useI18n } from "@/i18n/I18nProvider";
import {
  decimalRateToRationalStrings,
  defaultCurrencyScale,
  formatRationalRate,
} from "@/i18n/format";
import type { CaiShenClient } from "@/ipc/client";
import type {
  AccountRowDto,
  CurrencyDto,
  ExpectedInflowStatus,
  InvestmentRowDto,
  InvestmentsViewDto,
  QuoteDto,
  SignupBonusViewDto,
  ViewMode,
} from "@/ipc/types";
import { AccountNotesBox, formatNotesSnippet } from "./AccountNotesBox";
import { EmptyState } from "./EmptyState";
import { FooterAndSnapshot } from "./FooterAndSnapshot";
import { InvestmentsKpiStrip } from "./InvestmentsKpiStrip";
import { computeFilteredFooter } from "./RegisterGrid";
import {
  confirmDeleteAction,
  isZeroMinorBalance,
  ownerAccentColor,
  parseOptionalInt,
} from "./formHelpers";
import { ScreenHeader } from "./ScreenHeader";
import { SignupBonusPanel } from "./SignupBonusPanel";
import { StalenessBadge, localizeKind } from "./StalenessBadge";
import { StatusBanner, type BannerMessage } from "./StatusBanner";
import {
  ClosedBadge,
  StatusFilterBar,
  isClosedOnDate,
  matchesStatusFilter,
  type AccountStatusFilter,
} from "./StatusFilterBar";
import { TabBar } from "./TabBar";
import { InvestmentsSpreadsheet, ViewModeToggle } from "./spreadsheet";
import {
  closeInlineAccount,
  confirmInlineAccountUnchanged,
  reopenInlineAccount,
  saveInlineAccountBalance,
} from "./spreadsheet/sheetActions";
import { buildAccountContextMenuEntries, useContextMenu } from "./ContextMenu";
import { useScreenActions } from "./useScreenActions";

export interface InvestmentsQuotesScreenProps {
  client: CaiShenClient;
  view: InvestmentsViewDto;
  currencies: CurrencyDto[];
  quotes: QuoteDto[];
  signupBonuses?: readonly SignupBonusViewDto[];
  statusFilter?: AccountStatusFilter;
  onStatusFilterChange?: (next: AccountStatusFilter) => void;
  viewMode?: ViewMode;
  onChangeViewMode?: (next: ViewMode) => void;
  maskAmounts?: boolean;
  enterAdvancesRow?: boolean;
  showZeroBalances?: boolean;
  confirmBeforeDelete?: boolean;
  today: string;
  reportingCurrency: string;
  reportingScale: number;
  onDataUpdated: () => Promise<void>;
  onLockedError: () => void;
  onSelectRow: (row: AccountRowDto) => void;
}

interface InflowDraft {
  reason: string;
  tax_year: string;
  status: ExpectedInflowStatus;
  received_on: string;
}

function buildCounterpartyDrafts(
  rows: readonly InvestmentRowDto[],
  prev?: Record<number, string>,
): Record<number, string> {
  const next: Record<number, string> = {};
  for (const item of rows) {
    if (item.account.kind === "receivable") {
      next[item.account.id] =
        prev && item.account.id in prev
          ? (prev[item.account.id] ?? "")
          : (item.counterparty_name ?? "");
    }
  }
  return next;
}

function buildInflowDrafts(
  rows: readonly InvestmentRowDto[],
  prev?: Record<number, InflowDraft>,
): Record<number, InflowDraft> {
  const next: Record<number, InflowDraft> = {};
  for (const item of rows) {
    if (item.account.kind === "expected_inflow") {
      next[item.account.id] =
        prev && item.account.id in prev
          ? prev[item.account.id]!
          : {
              reason: item.inflow_reason ?? "",
              tax_year: item.inflow_tax_year != null ? String(item.inflow_tax_year) : "",
              status: item.inflow_status === "received" ? "received" : "open",
              received_on: item.inflow_received_on ?? "",
            };
    }
  }
  return next;
}

export const InvestmentsQuotesScreen = memo(function InvestmentsQuotesScreen({
  client,
  view,
  currencies,
  quotes,
  signupBonuses = [],
  statusFilter,
  onStatusFilterChange,
  viewMode = "boxes",
  onChangeViewMode,
  maskAmounts = false,
  enterAdvancesRow = true,
  showZeroBalances = true,
  confirmBeforeDelete = true,
  today,
  reportingCurrency,
  reportingScale,
  onDataUpdated,
  onLockedError,
  onSelectRow,
}: InvestmentsQuotesScreenProps) {
  const { t, formatMoney, formatDate, formatError } = useI18n();
  const { openContextMenu } = useContextMenu();
  const [tab, setTab] = useState<"accounts" | "quotes">("accounts");
  const [localStatusFilter, setLocalStatusFilter] = useState<AccountStatusFilter>("open");
  const effectiveStatusFilter = statusFilter ?? localStatusFilter;
  const handleStatusFilterChange = onStatusFilterChange ?? setLocalStatusFilter;
  const amountClass = maskAmounts ? "mono-num text-strong amount-masked" : "mono-num text-strong";

  const [banner, setBanner] = useState<BannerMessage | null>(null);
  const { handleError, openExternalUrl: handleOpenLogin } = useScreenActions({
    client,
    onLockedError,
    onBanner: setBanner,
  });
  const [counterpartyDrafts, setCounterpartyDrafts] = useState<Record<number, string>>(() =>
    buildCounterpartyDrafts(view.rows),
  );
  const [inflowDrafts, setInflowDrafts] = useState<Record<number, InflowDraft>>(() =>
    buildInflowDrafts(view.rows),
  );
  const [busyAccountId, setBusyAccountId] = useState<number | null>(null);
  const prevRowsRef = useRef(view.rows);

  // Currency form state
  const [currencyCode, setCurrencyCode] = useState("");
  const [currencyScale, setCurrencyScale] = useState("2");
  const [currencyBusy, setCurrencyBusy] = useState(false);

  // Quote form state
  const [quoteBase, setQuoteBase] = useState("");
  const [quoteCurrency, setQuoteCurrency] = useState(reportingCurrency || "USD");
  const [quoteRate, setQuoteRate] = useState("");
  const [quoteAsOf, setQuoteAsOf] = useState(today);
  const [quoteBusy, setQuoteBusy] = useState(false);

  useEffect(() => {
    setQuoteAsOf((prev) => prev || today);
  }, [today]);

  useEffect(() => {
    setQuoteCurrency(reportingCurrency || "USD");
  }, [reportingCurrency]);

  useEffect(() => {
    if (prevRowsRef.current === view.rows) {
      return;
    }
    prevRowsRef.current = view.rows;
    setCounterpartyDrafts((prev) => buildCounterpartyDrafts(view.rows, prev));
    setInflowDrafts((prev) => buildInflowDrafts(view.rows, prev));
  }, [view.rows]);

  const handleSaveCounterparty = async (row: InvestmentRowDto) => {
    const counterparty = (counterpartyDrafts[row.account.id] ?? "").trim();
    setBusyAccountId(row.account.id);
    setBanner(null);
    try {
      await client.setReceivableDetail({
        account_id: row.account.id,
        counterparty_name: counterparty,
      });
      setBanner({
        kind: "success",
        text: t("inv-counterparty-saved", { name: row.account.name }),
      });
      await onDataUpdated();
    } catch (err) {
      handleError(err);
    } finally {
      setBusyAccountId(null);
    }
  };

  const handleSaveInflow = async (row: InvestmentRowDto) => {
    const draft = inflowDrafts[row.account.id] ?? {
      reason: row.inflow_reason ?? "",
      tax_year: row.inflow_tax_year != null ? String(row.inflow_tax_year) : "",
      status: row.inflow_status === "received" ? "received" : "open",
      received_on: row.inflow_received_on ?? "",
    };
    const parsedTaxYear = parseOptionalInt(draft.tax_year, 1900, 9999);
    if (parsedTaxYear === "INVALID") {
      setBanner({ kind: "error", text: formatError("invalid_constraint") });
      return;
    }
    setBusyAccountId(row.account.id);
    setBanner(null);
    try {
      await client.setExpectedInflowDetail({
        account_id: row.account.id,
        reason: draft.reason.trim() || null,
        tax_year: parsedTaxYear,
        status: draft.status,
        received_on: draft.received_on.trim() || null,
      });
      setBanner({
        kind: "success",
        text: t("inv-inflow-saved", { name: row.account.name }),
      });
      setInflowDrafts((prev) => {
        const next = { ...prev };
        delete next[row.account.id];
        return next;
      });
      await onDataUpdated();
    } catch (err) {
      handleError(err);
    } finally {
      setBusyAccountId(null);
    }
  };

  const handleUpsertCurrency = async (e: FormEvent) => {
    e.preventDefault();
    const code = currencyCode.trim().toUpperCase();
    const scaleNum = parseOptionalInt(currencyScale, 0, 18);
    if (!code || scaleNum === null || scaleNum === "INVALID") {
      setBanner({ kind: "error", text: formatError("invalid_constraint") });
      return;
    }
    setCurrencyBusy(true);
    setBanner(null);
    try {
      const saved = await client.upsertCurrency({ code, scale: scaleNum });
      setCurrencyCode("");
      setCurrencyScale("2");
      setBanner({
        kind: "success",
        text: t("inv-currency-saved", { code: saved.code, scale: saved.scale }),
      });
      await onDataUpdated();
    } catch (err) {
      handleError(err);
    } finally {
      setCurrencyBusy(false);
    }
  };

  const handleAddQuote = async (e: FormEvent) => {
    e.preventDefault();
    const base = quoteBase.trim().toUpperCase();
    const quote = quoteCurrency.trim().toUpperCase();
    const rational = decimalRateToRationalStrings(quoteRate);
    if (!rational) {
      setBanner({ kind: "error", text: t("inv-quote-rate-invalid") });
      return;
    }
    if (!base || !quote || !quoteAsOf.trim()) {
      setBanner({ kind: "error", text: formatError("invalid_constraint") });
      return;
    }
    setQuoteBusy(true);
    setBanner(null);
    try {
      const added = await client.addQuote({
        base_code: base,
        quote_currency: quote,
        numerator: rational.numerator,
        denominator: rational.denominator,
        as_of: quoteAsOf.trim(),
      });
      setQuoteRate("");
      setBanner({
        kind: "success",
        text: t("inv-quote-added", {
          base: added.base_code,
          quote: added.quote_currency,
          rate: formatRationalRate(added.numerator, added.denominator),
          date: formatDate(added.as_of),
        }),
      });
      await onDataUpdated();
    } catch (err) {
      handleError(err);
    } finally {
      setQuoteBusy(false);
    }
  };

  const handleDeleteQuote = async (quoteId: number) => {
    if (!confirmDeleteAction(confirmBeforeDelete, t("confirm-delete-prompt"))) {
      return;
    }
    setBanner(null);
    try {
      await client.deleteQuote(quoteId);
      setBanner({ kind: "success", text: t("inv-quote-deleted") });
      await onDataUpdated();
    } catch (err) {
      handleError(err);
    }
  };

  const displayedRows = useMemo(
    () =>
      view.rows.filter(
        (item) =>
          matchesStatusFilter(isClosedOnDate(item.account.closed_on, today), effectiveStatusFilter) &&
          (showZeroBalances || !isZeroMinorBalance(item.account.balance_minor)),
      ),
    [view.rows, effectiveStatusFilter, showZeroBalances, today],
  );
  const accountRows = useMemo(() => displayedRows.map((r) => r.account), [displayedRows]);
  const effectiveFooter = useMemo(
    () =>
      effectiveStatusFilter === "closed" || !showZeroBalances
        ? computeFilteredFooter(accountRows, view.footer, null, reportingCurrency, today)
        : view.footer,
    [accountRows, effectiveStatusFilter, reportingCurrency, showZeroBalances, today, view.footer],
  );

  return (
    <section className="screen-shell screen-shell--fixed" data-testid="investments-screen">
      <ScreenHeader
        title={t("inv-title")}
        subtitle={t("inv-subtitle")}
        actions={
          <div className="row-wrap">
            <TabBar
              ariaLabel={t("inv-title")}
              activeTab={tab}
              tabs={[
                {
                  id: "accounts" as const,
                  label: t("inv-tab-accounts"),
                  count: displayedRows.length,
                  testId: "inv-tab-accounts",
                },
                {
                  id: "quotes" as const,
                  label: t("inv-tab-quotes"),
                  count: quotes.length,
                  testId: "inv-tab-quotes",
                },
              ]}
              onSelect={setTab}
            />
            {tab === "accounts" && onChangeViewMode && (
              <ViewModeToggle
                mode={viewMode}
                onChange={onChangeViewMode}
                testId="investments-view-mode"
              />
            )}
          </div>
        }
      />

      <StatusBanner banner={banner} onDismiss={() => setBanner(null)} testId="inv-banner" />

      {tab === "accounts" ? (
        <>
          <div className="screen-filter-bar">
            <StatusFilterBar
              value={effectiveStatusFilter}
              onChange={handleStatusFilterChange}
              testId="investments-status-filter"
            />
            <span className="tag-badge" data-testid="inv-row-count">
              {t("register-row-count", { count: displayedRows.length })}
            </span>
          </div>

          <InvestmentsKpiStrip
            rows={displayedRows}
            reportingCurrency={reportingCurrency}
            reportingScale={reportingScale}
            maskAmounts={maskAmounts}
          />

          {viewMode === "spreadsheet" ? (
            <div className="nw-scroll" data-testid="investments-spreadsheet-wrap">
              <InvestmentsSpreadsheet
                client={client}
                rows={displayedRows}
                today={today}
                reportingCurrency={reportingCurrency}
                reportingScale={reportingScale}
                maskAmounts={maskAmounts}
                enterAdvancesRow={enterAdvancesRow}
                showZeroBalances={showZeroBalances}
                onDataUpdated={onDataUpdated}
                onLockedError={onLockedError}
                onBanner={setBanner}
                onSelectRow={onSelectRow}
              />
            </div>
          ) : (
            <section
              className="nw-scroll"
              aria-label={t("inv-title")}
              data-testid="investments-list"
            >
          {displayedRows.length === 0 ? (
            <EmptyState
              message={
                effectiveStatusFilter === "closed"
                  ? t("status-filter-empty-closed")
                  : t("inv-empty")
              }
            />
          ) : (
            displayedRows.map((item) => {
              const acct = item.account;
              const isClosed = isClosedOnDate(acct.closed_on, today);
              const scale = acct.currency_scale ?? defaultCurrencyScale(acct.currency);
              const accentColor = ownerAccentColor(acct.is_joint, acct.primary_owner_color);
              const cardStyle = { "--row-owner-accent": accentColor } as CSSProperties;
              const isBusy = busyAccountId === acct.id;
              const inflowDraft = inflowDrafts[acct.id];

              return (
                <article
                  key={acct.id}
                  className={isClosed ? "inv-card inv-card--closed" : "inv-card"}
                  style={cardStyle}
                  data-testid={`inv-row-${acct.id}`}
                  onContextMenu={(e) => {
                    const ctx = {
                      client,
                      today,
                      onDataUpdated,
                      onLockedError,
                      onBanner: setBanner,
                      t,
                      formatError,
                    };
                    openContextMenu(
                      e,
                      buildAccountContextMenuEntries({
                        account: acct,
                        today,
                        formatMoney,
                        t,
                        onConfirmUnchanged: () => confirmInlineAccountUnchanged(ctx, acct),
                        onClearBalance: () => saveInlineAccountBalance(ctx, acct, null),
                        onOpenDetails: () => onSelectRow(acct),
                        onOpenLogin: handleOpenLogin,
                        onCloseAccount: () => closeInlineAccount(ctx, acct),
                        onReopenAccount: () => reopenInlineAccount(ctx, acct),
                      }),
                    );
                  }}
                >
                  <div className="inv-card-header">
                    <div className="review-card-title-row">
                      {!acct.is_joint && acct.primary_owner_color && (
                        <span
                          className="owner-dot"
                          style={{ background: acct.primary_owner_color }}
                          aria-hidden="true"
                        />
                      )}
                      <strong>{acct.name}</strong>
                      <span className="tag-badge">{localizeKind(acct.kind, t)}</span>
                      {isClosed && (
                        <ClosedBadge
                          closedOn={acct.closed_on}
                          testId={`inv-closed-badge-${acct.id}`}
                        />
                      )}
                      <StalenessBadge staleness={acct.staleness} />
                      {acct.is_joint && (
                        <span className="tag-badge tag-badge--joint">{t("badge-joint")}</span>
                      )}
                      {(() => {
                        const snippet = formatNotesSnippet(acct.notes);
                        return snippet ? (
                          <span
                            className="account-notes-snippet"
                            title={acct.notes ?? undefined}
                            data-testid={`inv-notes-snippet-${acct.id}`}
                          >
                            {t("acct-notes-indicator", { snippet })}
                          </span>
                        ) : null;
                      })()}
                      {item.missing_quote && (
                        <span
                          className="status-badge status-badge--aging"
                          data-testid={`inv-missing-quote-${acct.id}`}
                        >
                          {t("inv-missing-quote")}
                        </span>
                      )}
                      {acct.kind === "expected_inflow" && (
                        <span
                          className={`status-badge ${
                            item.inflow_status === "received"
                              ? "status-badge--unknown"
                              : "status-badge--fresh"
                          }`}
                          data-testid={`inv-inflow-badge-${acct.id}`}
                        >
                          {item.inflow_status === "received"
                            ? t("inv-inflow-status-received")
                            : t("inv-inflow-status-open")}
                        </span>
                      )}
                    </div>

                    <div className="btn-row">
                      {acct.login_url && (
                        <button
                          type="button"
                          className="btn-sm btn-subtle"
                          onClick={() => void handleOpenLogin(acct.login_url!)}
                        >
                          {t("register-open-login")}
                        </button>
                      )}
                      <button
                        type="button"
                        className="btn-sm btn-subtle"
                        onClick={() => onSelectRow(acct)}
                      >
                        {t("register-inspect-row")}
                      </button>
                    </div>
                  </div>

                  <div className="inv-amounts-row">
                    <div className="metric-item" data-testid={`inv-native-${acct.id}`}>
                      <span className="metric-label">
                        {t("inv-col-native-balance")} ({acct.currency})
                      </span>
                      <span className={amountClass}>
                        {formatMoney(acct.balance_minor, acct.currency, scale)}
                      </span>
                    </div>

                    <div className="metric-item" data-testid={`inv-converted-${acct.id}`}>
                      <span className="metric-label">
                        {t("inv-col-converted-balance", { currency: reportingCurrency })}
                      </span>
                      <span className={amountClass}>
                        {item.missing_quote
                          ? t("balance-unknown-dash")
                          : formatMoney(
                              acct.converted_balance_minor,
                              reportingCurrency,
                              reportingScale,
                            )}
                      </span>
                    </div>

                    <div className="metric-item">
                      <span className="metric-label">{t("col-owners")}</span>
                      <span>{acct.owner_names.join(", ")}</span>
                    </div>

                    <div className="metric-item">
                      <span className="metric-label">{t("col-last-checked")}</span>
                      <span className="mono-num">{formatDate(acct.last_checked)}</span>
                    </div>
                  </div>

                  {/* Receivable Counterparty Editor */}
                  {acct.kind === "receivable" && (
                    <div className="inv-detail-editor">
                      <label className="field" style={{ flex: 1 }}>
                        <span className="field-label">{t("inv-counterparty-label")}</span>
                        <input
                          type="text"
                          aria-label={`${acct.name} ${t("inv-counterparty-label")}`}
                          placeholder={t("inv-counterparty-placeholder")}
                          value={counterpartyDrafts[acct.id] ?? ""}
                          disabled={isBusy}
                          onChange={(e) =>
                            setCounterpartyDrafts((prev) => ({
                              ...prev,
                              [acct.id]: e.target.value,
                            }))
                          }
                        />
                      </label>
                      <button
                        type="button"
                        className="btn-primary btn-sm"
                        disabled={isBusy}
                        onClick={() => void handleSaveCounterparty(item)}
                      >
                        {t("inv-counterparty-save")}
                      </button>
                    </div>
                  )}

                  {/* Expected Inflow Status & Metadata Editor */}
                  {acct.kind === "expected_inflow" && inflowDraft && (
                    <div className="inv-detail-editor">
                      <label className="field">
                        <span className="field-label">{t("inv-inflow-status")}</span>
                        <select
                          aria-label={`${acct.name} ${t("inv-inflow-status")}`}
                          value={inflowDraft.status}
                          disabled={isBusy}
                          onChange={(e) =>
                            setInflowDrafts((prev) => ({
                              ...prev,
                              [acct.id]: {
                                ...inflowDraft,
                                status: e.target.value as ExpectedInflowStatus,
                              },
                            }))
                          }
                        >
                          <option value="open">{t("inv-inflow-status-open")}</option>
                          <option value="received">{t("inv-inflow-status-received")}</option>
                        </select>
                      </label>

                      <label className="field" style={{ flex: 1 }}>
                        <span className="field-label">{t("inv-inflow-reason")}</span>
                        <input
                          type="text"
                          aria-label={`${acct.name} ${t("inv-inflow-reason")}`}
                          value={inflowDraft.reason}
                          disabled={isBusy}
                          onChange={(e) =>
                            setInflowDrafts((prev) => ({
                              ...prev,
                              [acct.id]: { ...inflowDraft, reason: e.target.value },
                            }))
                          }
                        />
                      </label>

                      <label className="field" style={{ width: "92px" }}>
                        <span className="field-label">{t("inv-inflow-tax-year")}</span>
                        <input
                          type="number"
                          aria-label={`${acct.name} ${t("inv-inflow-tax-year")}`}
                          value={inflowDraft.tax_year}
                          disabled={isBusy}
                          onChange={(e) =>
                            setInflowDrafts((prev) => ({
                              ...prev,
                              [acct.id]: { ...inflowDraft, tax_year: e.target.value },
                            }))
                          }
                        />
                      </label>

                      <label className="field" style={{ width: "140px" }}>
                        <span className="field-label">{t("inv-inflow-received-on")}</span>
                        <input
                          type="text"
                          className="mono-num"
                          aria-label={`${acct.name} ${t("inv-inflow-received-on")}`}
                          placeholder="YYYY-MM-DD"
                          value={inflowDraft.received_on}
                          disabled={isBusy}
                          onChange={(e) =>
                            setInflowDrafts((prev) => ({
                              ...prev,
                              [acct.id]: { ...inflowDraft, received_on: e.target.value },
                            }))
                          }
                        />
                      </label>

                      <button
                        type="button"
                        className="btn-primary btn-sm"
                        disabled={isBusy}
                        onClick={() => void handleSaveInflow(item)}
                      >
                        {t("inv-inflow-save")}
                      </button>
                    </div>
                  )}

                  <AccountNotesBox
                    client={client}
                    account={acct}
                    onDataUpdated={onDataUpdated}
                    onLockedError={onLockedError}
                    onBanner={setBanner}
                  />

                  <SignupBonusPanel
                    client={client}
                    account={acct}
                    bonuses={signupBonuses}
                    today={today}
                    onDataUpdated={onDataUpdated}
                    onLockedError={onLockedError}
                    onBanner={setBanner}
                  />
                </article>
              );
            })
          )}
        </section>
          )}
        </>
      ) : (
        <div className="nw-scroll">
          {/* Currencies & Manual Quotes Panel */}
          <section className="quotes-panel" aria-label={t("inv-quotes-title")} data-testid="quotes-panel">
          <div className="field-hint">{t("inv-fx-checking-note")}</div>

          {/* Currencies / Units */}
          <section className="secret-box">
            <strong>{t("inv-currencies-title")}</strong>
            <div className="chip-group" data-testid="currency-list">
              {currencies.map((cur) => (
                <span key={cur.code} className="tag-badge mono-num">
                  {cur.code} (10^{cur.scale})
                </span>
              ))}
            </div>
            <form
              className="quotes-form-inline"
              onSubmit={(e) => void handleUpsertCurrency(e)}
            >
              <input
                type="text"
                aria-label={t("inv-currency-code")}
                placeholder={t("inv-currency-code")}
                value={currencyCode}
                onChange={(e) => setCurrencyCode(e.target.value)}
                style={{ width: "120px" }}
              />
              <input
                type="number"
                min={0}
                max={18}
                aria-label={t("inv-currency-scale")}
                value={currencyScale}
                onChange={(e) => setCurrencyScale(e.target.value)}
                style={{ width: "74px" }}
              />
              <button
                type="submit"
                className="btn-primary btn-sm"
                disabled={currencyBusy || !currencyCode.trim()}
              >
                {t("inv-currency-save")}
              </button>
            </form>
          </section>

          {/* Manual Quotes */}
          <section className="secret-box">
            <div>
              <strong>{t("inv-quotes-title")}</strong>
              <div className="field-hint">{t("inv-quotes-subtitle")}</div>
            </div>

            <form className="form-grid" onSubmit={(e) => void handleAddQuote(e)}>
              <div className="form-grid-2">
                <label className="field">
                  <span className="field-label">{t("inv-quote-base")}</span>
                  <input
                    type="text"
                    list="inv-currency-codes"
                    aria-label={t("inv-quote-base")}
                    value={quoteBase}
                    onChange={(e) => setQuoteBase(e.target.value)}
                  />
                </label>
                <label className="field">
                  <span className="field-label">{t("inv-quote-currency")}</span>
                  <input
                    type="text"
                    list="inv-currency-codes"
                    aria-label={t("inv-quote-currency")}
                    value={quoteCurrency}
                    onChange={(e) => setQuoteCurrency(e.target.value)}
                  />
                </label>
              </div>

              <datalist id="inv-currency-codes">
                {currencies.map((c) => (
                  <option key={c.code} value={c.code} />
                ))}
              </datalist>

              <div className="form-grid-2">
                <label className="field">
                  <span className="field-label">{t("inv-quote-rate")}</span>
                  <input
                    type="text"
                    className="mono-num"
                    aria-label={t("inv-quote-rate")}
                    placeholder="0.03"
                    value={quoteRate}
                    onChange={(e) => setQuoteRate(e.target.value)}
                  />
                </label>
                <label className="field">
                  <span className="field-label">{t("inv-quote-as-of")}</span>
                  <input
                    type="text"
                    className="mono-num"
                    aria-label={t("inv-quote-as-of")}
                    placeholder="YYYY-MM-DD"
                    value={quoteAsOf}
                    onChange={(e) => setQuoteAsOf(e.target.value)}
                  />
                </label>
              </div>

              <button
                type="submit"
                className="btn-primary btn-sm"
                disabled={quoteBusy || !quoteBase.trim() || !quoteRate.trim()}
              >
                {t("inv-quote-add")}
              </button>
            </form>

            {quotes.length === 0 ? (
              <div className="field-hint">{t("inv-quotes-empty")}</div>
            ) : (
              <div className="quotes-list" data-testid="quotes-list">
                {quotes.map((q) => (
                  <div key={q.id} className="quote-row" data-testid={`quote-row-${q.id}`}>
                    <div className="mono-num">
                      <strong>
                        1 {q.base_code} = {formatRationalRate(q.numerator, q.denominator)}{" "}
                        {q.quote_currency}
                      </strong>
                      <div className="field-hint">{formatDate(q.as_of)}</div>
                    </div>
                    <button
                      type="button"
                      className="btn-sm btn-danger"
                      onClick={() => void handleDeleteQuote(q.id)}
                    >
                      {t("inv-quote-delete")}
                    </button>
                  </div>
                ))}
              </div>
            )}
          </section>
        </section>
        </div>
      )}

      <FooterAndSnapshot
        footer={effectiveFooter}
        snapshot={view.snapshot}
        rows={accountRows}
        reportingCurrency={reportingCurrency}
        reportingScale={reportingScale}
        isFiltered={true}
        today={today}
      />
    </section>
  );
});
