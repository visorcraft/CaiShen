import { LedgerWriteButton } from "../LedgerWriteControls";
import { memo, useCallback, useMemo, useState, type CSSProperties, type ReactNode } from "react";
import { useI18n } from "@/i18n/I18nProvider";
import { getCachedCollator } from "@/i18n/format";
import type { MinorUnitsString, PolicyRowDto, VehicleRowDto } from "@/ipc/types";
import { isPolicyInactive } from "../StatusFilterBar";
import { computeInsuranceKpis } from "../InsuranceKpiStrip";
import { InsuranceRenewalCountdownPill } from "../InsuranceRenewalCountdownPill";
import { Last4CopyPill } from "../Last4CopyPill";
import { copyPlainText, useContextMenu, type ContextMenuEntry } from "../ContextMenu";
import { leadingSpan, useTableColumns, type TableColumnDef } from "../TableColumns";
import { STANDARD_CADENCES, ownerAccentColor } from "../formHelpers";
import {
  InlineDateCell,
  InlineMoneyCell,
  InlineNotesCell,
  InlineSelectCell,
  InlineUrlCell,
  MaskedMoneyValue,
  SortableHeader,
  SpreadsheetScrollFrame,
  SpreadsheetToolbar,
  compareMinorUnits,
  compareStrings,
  useSheetSort,
} from "./SpreadsheetPrimitives";
import { localizeSheetCadence } from "./sheetActions";

type PolicySortCol =
  | "carrier"
  | "type"
  | "policy_num"
  | "owner"
  | "term_start"
  | "term_end"
  | "premium"
  | "cadence"
  | "linked"
  | "notes"
  | "status";

/**
 * Exportable columns in `buildTsv` order. The AutoPay export column has no column of its own;
 * it is rendered as a badge inside the Status cell, so it follows Status visibility.
 */
const TSV_COLUMN_IDS = [
  "carrier",
  "type",
  "owner",
  "term_start",
  "term_end",
  "premium",
  "cadence",
  "status",
  "linked",
  "status",
  "notes",
] as const;

export interface InsuranceSpreadsheetProps {
  rows: readonly PolicyRowDto[];
  vehicles?: readonly VehicleRowDto[];
  today: string;
  reportingCurrency: string;
  reportingScale: number;
  maskAmounts?: boolean;
  lockEpoch?: number;
  enterAdvancesRow?: boolean;
  emptyMessage?: string;
  emptyAction?: ReactNode;
  onUpdatePolicyInline?: (
    row: PolicyRowDto,
    patch: {
      premium_amount_minor?: MinorUnitsString | null;
      term_start?: string | null;
      term_end?: string | null;
      login_url?: string | null;
      premium_cadence?: string | null;
      notes?: string | null;
    },
  ) => Promise<void | boolean>;
  onOpenLogin?: (url: string) => void;
  onEditPolicy?: (row: PolicyRowDto) => void;
  onDeletePolicy?: (id: number) => void | Promise<void>;
}

export const InsuranceSpreadsheet = memo(function InsuranceSpreadsheet({
  rows,
  vehicles,
  today,
  reportingCurrency,
  reportingScale,
  maskAmounts = false,
  lockEpoch = 0,
  enterAdvancesRow = true,
  emptyMessage,
  emptyAction,
  onUpdatePolicyInline,
  onEditPolicy,
  onOpenLogin,
  onDeletePolicy,
}: InsuranceSpreadsheetProps) {
  const { locale, t, formatDate, formatMoney } = useI18n();
  const { openContextMenu, openMenuAtElement } = useContextMenu();
  const [queryState, setQueryState] = useState<{ epoch: number; value: string }>({
    epoch: lockEpoch,
    value: "",
  });
  const query = queryState.epoch === lockEpoch ? queryState.value : "";
  const setQuery = useCallback(
    (next: string) => setQueryState({ epoch: lockEpoch, value: next }),
    [lockEpoch],
  );
  const { sortCol, sortDir, toggleSort } = useSheetSort<PolicySortCol>("carrier");
  const collator = useMemo(() => getCachedCollator(locale), [locale]);
  const dash = t("balance-unknown-dash");
  const cadenceOptions = [
    { value: "", label: dash },
    ...STANDARD_CADENCES.map(({ code, labelKey }) => ({ value: code, label: t(labelKey) })),
  ];

  const columns = useMemo<readonly TableColumnDef[]>(
    () => [
      { id: "carrier", label: t("sheet-col-carrier"), locked: true },
      { id: "type", label: t("sheet-col-type") },
      { id: "policy_num", label: t("sheet-col-policy-num") },
      { id: "owner", label: t("sheet-col-owner") },
      { id: "term_start", label: t("sheet-col-term-start") },
      { id: "term_end", label: t("sheet-col-term-end") },
      { id: "premium", label: t("sheet-col-premium") },
      { id: "cadence", label: t("sheet-col-cadence") },
      { id: "login", label: t("sheet-col-login") },
      { id: "linked", label: t("sheet-col-linked-asset") },
      { id: "notes", label: t("sheet-col-notes") },
      { id: "status", label: t("sheet-col-status") },
      { id: "actions", label: t("sheet-col-actions"), locked: true },
    ],
    [t],
  );
  const cols = useTableColumns("insurance", columns, lockEpoch);

  const vehicleNameById = useMemo(() => {
    const map = new Map<number, string>();
    for (const v of vehicles ?? []) {
      map.set(v.id, v.nickname);
    }
    return map;
  }, [vehicles]);

  const linkedAssetsLabel = useCallback(
    (policy: PolicyRowDto): string => {
      const parts: string[] = [];
      if (policy.linked_property_nickname) {
        parts.push(policy.linked_property_nickname);
      }
      for (const vid of policy.linked_vehicle_ids) {
        parts.push(vehicleNameById.get(vid) ?? `#${vid}`);
      }
      return parts.join(", ");
    },
    [vehicleNameById],
  );

  const visibleRows = useMemo(() => {
    const q = query.trim().toLowerCase();
    const filtered = rows.filter((row) => {
      if (!q) {
        return true;
      }
      const hay = [
        row.carrier_name,
        row.policy_type,
        row.last4 ?? "",
        row.owner_names.join(" "),
        linkedAssetsLabel(row),
        row.notes ?? "",
      ]
        .join(" ")
        .toLowerCase();
      return hay.includes(q);
    });

    const dir = sortDir === "asc" ? 1 : -1;
    filtered.sort((a, b) => {
      let cmp = 0;
      switch (sortCol) {
        case "carrier":
          cmp = compareStrings(a.carrier_name, b.carrier_name, collator);
          break;
        case "type":
          cmp = compareStrings(a.policy_type, b.policy_type, collator);
          break;
        case "policy_num":
          cmp = compareStrings(a.last4, b.last4, collator);
          break;
        case "owner":
          cmp = compareStrings(
            a.owner_names.join(", "),
            b.owner_names.join(", "),
            collator,
          );
          break;
        case "term_start":
          cmp = compareStrings(a.term_start, b.term_start, collator);
          break;
        case "term_end":
          cmp = compareStrings(a.term_end, b.term_end, collator);
          break;
        case "premium":
          cmp = compareMinorUnits(a.premium_amount_minor, b.premium_amount_minor);
          break;
        case "cadence":
          cmp = compareStrings(a.premium_cadence, b.premium_cadence, collator);
          break;
        case "linked":
          cmp = compareStrings(linkedAssetsLabel(a), linkedAssetsLabel(b), collator);
          break;
        case "notes":
          cmp = compareStrings(a.notes, b.notes, collator);
          break;
        case "status":
          cmp =
            Number(isPolicyInactive(a.term_end, today)) -
            Number(isPolicyInactive(b.term_end, today));
          break;
      }
      if (cmp === 0) {
        cmp = compareStrings(a.carrier_name, b.carrier_name, collator);
      }
      return cmp * dir;
    });

    return filtered;
  }, [collator, linkedAssetsLabel, query, rows, sortCol, sortDir, today]);

  const insuranceTotals = useMemo(
    () => computeInsuranceKpis(visibleRows, today, reportingCurrency, reportingScale),
    [reportingCurrency, reportingScale, today, visibleRows],
  );

  const buildTsv = useCallback(
    () => {
      const keep = TSV_COLUMN_IDS.map((colId) => cols.isVisible(colId));
      return {
        headers: [
          t("sheet-col-carrier"),
          t("sheet-col-type"),
          t("sheet-col-owner"),
          t("sheet-col-term-start"),
          t("sheet-col-term-end"),
          t("sheet-col-premium"),
          t("sheet-col-cadence"),
          t("sheet-col-autopay"),
          t("sheet-col-linked-asset"),
          t("sheet-col-status"),
          t("sheet-col-notes"),
        ].filter((_, index) => keep[index]),
        rows: visibleRows.map((row) => {
          const inactive = isPolicyInactive(row.term_end, today);
          return [
            row.carrier_name,
            row.policy_type,
            row.owner_names.join(", ") || dash,
            row.term_start ? formatDate(row.term_start) : dash,
            row.term_end ? formatDate(row.term_end) : dash,
            formatMoney(row.premium_amount_minor, reportingCurrency, reportingScale),
            localizeSheetCadence(row.premium_cadence, t),
            row.autopay ? t("ccol-bool-true") : t("ccol-bool-false"),
            linkedAssetsLabel(row) || dash,
            inactive ? t("status-filter-inactive") : t("status-filter-active"),
            (row.notes ?? "").trim() || dash,
          ].filter((_, index) => keep[index]);
        }),
      };
    },
    [cols, dash, formatDate, formatMoney, linkedAssetsLabel, reportingCurrency, reportingScale, t, today, visibleRows],
  );

  /** Visible columns before the first total column; the totals label spans them. */
  const premiumIndex = cols.visibleIds.indexOf("premium");
  const cadenceIndex = cols.visibleIds.indexOf("cadence");
  const totalsLabelSpan = leadingSpan(cols.visibleIds, ["premium", "cadence"]);
  /** The trailing spacer covers every visible column after the last total column. */
  const trailingStartIndex = Math.max(totalsLabelSpan, premiumIndex + 1, cadenceIndex + 1);

  return (
    <div className="spreadsheet-section" data-testid="insurance-spreadsheet">
      <SpreadsheetToolbar
        query={query}
        onQueryChange={setQuery}
        rowCount={visibleRows.length}
        totalCount={rows.length}
        onCopyTsv={buildTsv}
        maskAmounts={maskAmounts}
        testId="insurance-sheet-toolbar"
      >
        {cols.button}
      </SpreadsheetToolbar>
      {cols.panel}
      <SpreadsheetScrollFrame>
        <table className="spreadsheet-table" data-spreadsheet-table="insurance">
          <thead>
            <tr onContextMenu={cols.onHeaderContextMenu}>
              {cols.visibleIds.map((colId) => {
                switch (colId) {
                  case "carrier":
                    return <SortableHeader key={colId} column="carrier" label={t("sheet-col-carrier")} activeCol={sortCol} direction={sortDir} onSort={toggleSort} className="spreadsheet-col-sticky" />;
                  case "type":
                    return <SortableHeader key={colId} column="type" label={t("sheet-col-type")} activeCol={sortCol} direction={sortDir} onSort={toggleSort} />;
                  case "policy_num":
                    return <SortableHeader key={colId} column="policy_num" label={t("sheet-col-policy-num")} activeCol={sortCol} direction={sortDir} onSort={toggleSort} />;
                  case "owner":
                    return <SortableHeader key={colId} column="owner" label={t("sheet-col-owner")} activeCol={sortCol} direction={sortDir} onSort={toggleSort} />;
                  case "term_start":
                    return <SortableHeader key={colId} column="term_start" label={t("sheet-col-term-start")} activeCol={sortCol} direction={sortDir} onSort={toggleSort} />;
                  case "term_end":
                    return <SortableHeader key={colId} column="term_end" label={t("sheet-col-term-end")} activeCol={sortCol} direction={sortDir} onSort={toggleSort} />;
                  case "premium":
                    return <SortableHeader key={colId} column="premium" label={t("sheet-col-premium")} activeCol={sortCol} direction={sortDir} onSort={toggleSort} numeric />;
                  case "cadence":
                    return <SortableHeader key={colId} column="cadence" label={t("sheet-col-cadence")} activeCol={sortCol} direction={sortDir} onSort={toggleSort} />;
                  case "login":
                    return <th key={colId} scope="col">{t("sheet-col-login")}</th>;
                  case "linked":
                    return <SortableHeader key={colId} column="linked" label={t("sheet-col-linked-asset")} activeCol={sortCol} direction={sortDir} onSort={toggleSort} />;
                  case "notes":
                    return <SortableHeader key={colId} column="notes" label={t("sheet-col-notes")} activeCol={sortCol} direction={sortDir} onSort={toggleSort} />;
                  case "status":
                    return <SortableHeader key={colId} column="status" label={t("sheet-col-status")} activeCol={sortCol} direction={sortDir} onSort={toggleSort} />;
                  case "actions":
                    return <th key={colId} scope="col" className="spreadsheet-th--actions">{t("sheet-col-actions")}</th>;
                  default:
                    return null;
                }
              })}
            </tr>
          </thead>
          <tbody>
            {visibleRows.length === 0 ? (
              <tr>
                <td colSpan={cols.visibleCount} className="spreadsheet-empty-cell">
                  <span>{query.trim() ? t("sheet-empty") : (emptyMessage ?? t("sheet-empty"))}</span>
                  {!query.trim() && emptyAction ? (
                    <div style={{ marginTop: "8px" }}>{emptyAction}</div>
                  ) : null}
                </td>
              </tr>
            ) : (
              visibleRows.map((row, rowIndex) => {
                const inactive = isPolicyInactive(row.term_end, today);
                const accent = ownerAccentColor(row.is_joint, row.primary_owner_color);
                const linked = linkedAssetsLabel(row);
                const policyNum = row.last4
                  ? `••••${row.last4}`
                  : row.has_policy_number
                    ? t("secret-masked")
                    : dash;

                const renewalPill = (
                  <InsuranceRenewalCountdownPill
                    renewalDate={row.renewal_date}
                    today={today}
                    inactive={inactive}
                    compact
                    testId={`sheet-ins-renewal-pill-${row.id}`}
                  />
                );

                const buildMenuEntries = (): ContextMenuEntry[] => {
                  const entries: ContextMenuEntry[] = [];
                  if (onEditPolicy) {
                    entries.push({
                      id: "edit",
                      requiresWrite: true,
                      label: t("ctx-edit"),
                      onSelect: () => onEditPolicy(row),
                    });
                  }
                  const loginUrl = row.login_url;
                  if (onOpenLogin && loginUrl) {
                    entries.push({
                      id: "open-login",
                      label: t("register-open-login"),
                      onSelect: () => onOpenLogin(loginUrl),
                    });
                  }
                  entries.push({
                    id: "copy",
                    label: t("ctx-copy"),
                    onSelect: () => {
                      void copyPlainText(
                        maskAmounts
                          ? `${row.carrier_name} (${row.policy_type})`
                          : `${row.carrier_name} (${row.policy_type}): ${formatMoney(row.premium_amount_minor, reportingCurrency, reportingScale)}`,
                      );
                    },
                  });
                  if (onDeletePolicy) {
                    entries.push({ id: "div-del", kind: "divider" });
                    entries.push({
                      id: "delete",
                      requiresWrite: true,
                      label: t("ctx-delete"),
                      danger: true,
                      onSelect: () => onDeletePolicy(row.id),
                    });
                  }
                  return entries;
                };

                return (
                  <tr
                    key={row.id}
                    className={
                      inactive
                        ? "spreadsheet-row row-owner-bar spreadsheet-row--closed"
                        : "spreadsheet-row row-owner-bar"
                    }
                    style={{ "--owner-accent": accent } as CSSProperties}
                    data-testid={`ins-sheet-row-${row.id}`}
                    data-search-record={`policy:${row.id}`}
                    onContextMenu={(e) => openContextMenu(e, buildMenuEntries())}
                  >
                    {cols.visibleIds.map((colId) => {
                      switch (colId) {
                        case "carrier":
                          return (
                            <td key={colId} className="spreadsheet-col-sticky spreadsheet-cell-name">
                              <LedgerWriteButton
                                type="button"
                                className="spreadsheet-link-btn"
                                data-sheet-row-edit="true"
                                disabled={!onEditPolicy}
                                title={t("ctx-edit")}
                                onClick={() => onEditPolicy?.(row)}
                              >
                                <span className="spreadsheet-name-text">{row.carrier_name}</span>
                              </LedgerWriteButton>
                            </td>
                          );
                        case "type":
                          return (
                            <td key={colId} className="spreadsheet-cell-nowrap">{row.policy_type}</td>
                          );
                        case "policy_num":
                          return (
                            <td
                              key={colId}
                              className="spreadsheet-cell-nowrap mono-num"
                              data-masked={
                                maskAmounts && (row.last4 || row.has_policy_number) ? "true" : undefined
                              }
                            >
                              {row.last4?.trim() || row.policy_number?.trim() ? (
                                <Last4CopyPill
                                  last4={row.last4}
                                  fullNumber={row.policy_number}
                                  privacyMode={maskAmounts}
                                  accountName={row.carrier_name}
                                  lockEpoch={lockEpoch}
                                  compact
                                  testId={`sheet-policy-num-pill-${row.id}`}
                                />
                              ) : (
                                policyNum
                              )}
                            </td>
                          );
                        case "owner":
                          return (
                            <td key={colId} className="spreadsheet-cell-nowrap">
                              <span className="spreadsheet-owner-cell">
                                <span
                                  className="owner-dot"
                                  style={{ background: accent }}
                                  aria-hidden="true"
                                />
                                <span>{row.owner_names.join(", ") || dash}</span>
                              </span>
                            </td>
                          );
                        case "term_start":
                          return (
                            <td
                              key={colId}
                              className={
                                onUpdatePolicyInline
                                  ? "spreadsheet-td--editable spreadsheet-cell-nowrap mono-num"
                                  : "spreadsheet-cell-nowrap mono-num"
                              }
                              data-copy-value={row.term_start ?? ""}
                            >
                              {onUpdatePolicyInline ? (
                                <InlineDateCell
                                  value={row.term_start}
                                  ariaLabel={t("sheet-col-term-start")}
                                  allowEmpty
                                  enterAdvancesRow={enterAdvancesRow}
                                  sheetCol="term_start"
                                  rowIndex={rowIndex}
                                  testId={`ins-sheet-term-start-${row.id}`}
                                  onSave={(term_start) => onUpdatePolicyInline(row, { term_start })}
                                />
                              ) : row.term_start ? formatDate(row.term_start) : dash}
                            </td>
                          );
                        case "term_end":
                          return (
                            <td
                              key={colId}
                              className={
                                onUpdatePolicyInline
                                  ? "spreadsheet-td--editable spreadsheet-cell-nowrap mono-num"
                                  : "spreadsheet-cell-nowrap mono-num"
                              }
                              data-copy-value={row.term_end ?? ""}
                            >
                              {onUpdatePolicyInline ? (
                                <InlineDateCell
                                  value={row.term_end}
                                  ariaLabel={t("sheet-col-term-end")}
                                  allowEmpty
                                  enterAdvancesRow={enterAdvancesRow}
                                  sheetCol="term_end"
                                  rowIndex={rowIndex}
                                  testId={`ins-sheet-term-end-${row.id}`}
                                  trailing={renewalPill}
                                  onSave={(term_end) => onUpdatePolicyInline(row, { term_end })}
                                />
                              ) : (
                                <span className="spreadsheet-renewal-cell">
                                  <span>{row.term_end ? formatDate(row.term_end) : dash}</span>
                                  {renewalPill}
                                </span>
                              )}
                            </td>
                          );
                        case "premium":
                          return (
                            <td
                              key={colId}
                              className={
                                onUpdatePolicyInline
                                  ? "spreadsheet-td--editable spreadsheet-td--num"
                                  : "spreadsheet-td--num"
                              }
                            >
                              {onUpdatePolicyInline ? (
                                <InlineMoneyCell
                                  valueMinor={row.premium_amount_minor}
                                  currency={reportingCurrency}
                                  scale={reportingScale}
                                  ariaLabel={t("sheet-col-premium")}
                                  allowEmpty
                                  maskAmounts={maskAmounts}
                                  enterAdvancesRow={enterAdvancesRow}
                                  sheetCol="premium"
                                  rowIndex={rowIndex}
                                  testId={`ins-sheet-premium-${row.id}`}
                                  onSave={(premium_amount_minor) => onUpdatePolicyInline(row, { premium_amount_minor })}
                                />
                              ) : (
                                <MaskedMoneyValue
                                  valueMinor={row.premium_amount_minor}
                                  currency={reportingCurrency}
                                  scale={reportingScale}
                                  maskAmounts={maskAmounts}
                                />
                              )}
                            </td>
                          );
                        case "cadence":
                          return (
                            <td
                              key={colId}
                              className={
                                onUpdatePolicyInline
                                  ? "spreadsheet-td--editable spreadsheet-cell-nowrap"
                                  : "spreadsheet-cell-nowrap"
                              }
                            >
                              {onUpdatePolicyInline ? (
                                <InlineSelectCell
                                  value={row.premium_cadence ?? ""}
                                  options={cadenceOptions}
                                  ariaLabel={t("sheet-col-cadence")}
                                  enterAdvancesRow={enterAdvancesRow}
                                  sheetCol="cadence"
                                  rowIndex={rowIndex}
                                  testId={`ins-sheet-cadence-${row.id}`}
                                  onSave={(cadence) => onUpdatePolicyInline(row, { premium_cadence: cadence || null })}
                                />
                              ) : localizeSheetCadence(row.premium_cadence, t)}
                            </td>
                          );
                        case "login":
                          return (
                            <td
                              key={colId}
                              className={
                                onUpdatePolicyInline
                                  ? "spreadsheet-td--editable spreadsheet-cell-nowrap"
                                  : "spreadsheet-cell-nowrap"
                              }
                              data-copy-value={row.login_url ?? ""}
                            >
                              <InlineUrlCell
                                value={row.login_url}
                                ariaLabel={t("detail-login-url")}
                                enterAdvancesRow={enterAdvancesRow}
                                rowIndex={rowIndex}
                                testId={`ins-sheet-login-${row.id}`}
                                allowEmpty
                                onOpenUrl={onOpenLogin}
                                onSave={onUpdatePolicyInline && ((login_url) => onUpdatePolicyInline(row, { login_url }))}
                              />
                            </td>
                          );
                        case "linked":
                          return (
                            <td key={colId} className="spreadsheet-cell-truncate" title={linked || undefined}>
                              {linked || <span className="spreadsheet-muted">{dash}</span>}
                            </td>
                          );
                        case "notes":
                          return (
                            <td
                              key={colId}
                              className={
                                onUpdatePolicyInline
                                  ? "spreadsheet-td--editable spreadsheet-cell-truncate"
                                  : "spreadsheet-cell-truncate"
                              }
                              title={row.notes ?? undefined}
                            >
                              {onUpdatePolicyInline ? (
                                <InlineNotesCell
                                  value={row.notes}
                                  ariaLabel={t("sheet-col-notes")}
                                  enterAdvancesRow={enterAdvancesRow}
                                  sheetCol="notes"
                                  rowIndex={rowIndex}
                                  testId={`ins-sheet-notes-${row.id}`}
                                  onSave={(notes) => onUpdatePolicyInline(row, { notes })}
                                />
                              ) : row.notes?.trim() || <span className="spreadsheet-muted">{dash}</span>}
                            </td>
                          );
                        case "status":
                          return (
                            <td key={colId} className="spreadsheet-cell-nowrap">
                              {inactive ? (
                                <span className="tag-badge tag-badge--closed">
                                  {t("status-filter-inactive")}
                                </span>
                              ) : (
                                <span style={{ display: "inline-flex", alignItems: "center", gap: "4px" }}>
                                  <span className="badge badge--fresh">
                                    {t("status-filter-active")}
                                  </span>
                                  {!row.autopay && (
                                    <span
                                      className="badge badge--aging"
                                      data-testid={`sheet-ins-manual-pay-badge-${row.id}`}
                                      title={t("ins-manual-pay-tooltip")}
                                    >
                                      {t("ins-manual-pay-badge")}
                                    </span>
                                  )}
                                </span>
                              )}
                            </td>
                          );
                        case "actions":
                          return (
                            <td key={colId} className="spreadsheet-td--actions">
                              <div className="spreadsheet-action-group">
                                <button
                                  type="button"
                                  className="spreadsheet-action-btn spreadsheet-action-btn--icon"
                                  aria-label={`${row.carrier_name} ${t("sheet-more-actions")}`}
                                  aria-haspopup="menu"
                                  title={t("sheet-more-actions")}
                                  data-testid={`ins-sheet-more-${row.id}`}
                                  onClick={(e) => openMenuAtElement(e.currentTarget, buildMenuEntries())}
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
          {visibleRows.length > 0 && (
            <tfoot className="spreadsheet-tfoot" data-testid="ins-sheet-tfoot">
              <tr className="spreadsheet-totals-row" data-testid="ins-sheet-totals">
                {cols.visibleIds.map((colId, index) => {
                  // The label cell spans the visible columns before the first total.
                  if (index < totalsLabelSpan) {
                    return index === 0 ? (
                      <td
                        key={colId}
                        className="spreadsheet-col-sticky"
                        colSpan={totalsLabelSpan}
                      >
                        <strong>{t("sheet-total-rows", { count: visibleRows.length })}</strong>
                      </td>
                    ) : null;
                  }
                  if (colId === "premium") {
                    return (
                      <td
                        key={colId}
                        className="spreadsheet-td--num mono-num"
                        data-testid="ins-sheet-total-annual"
                      >
                        {insuranceTotals.annualizedMinor !== null ? (
                          <>
                            <MaskedMoneyValue
                              valueMinor={insuranceTotals.annualizedMinor.toString()}
                              currency={reportingCurrency}
                              scale={reportingScale}
                              maskAmounts={maskAmounts}
                            />
                            <span className="spreadsheet-muted">{t("sheet-annual-suffix")}</span>
                          </>
                        ) : (
                          <span className="spreadsheet-muted">{dash}</span>
                        )}
                      </td>
                    );
                  }
                  if (colId === "cadence") {
                    return (
                      <td
                        key={colId}
                        className="spreadsheet-td--num spreadsheet-cell-nowrap mono-num"
                        data-testid="ins-sheet-total-monthly"
                      >
                        {insuranceTotals.monthlyEquivalentMinor !== null ? (
                          <>
                            <MaskedMoneyValue
                              valueMinor={insuranceTotals.monthlyEquivalentMinor.toString()}
                              currency={reportingCurrency}
                              scale={reportingScale}
                              maskAmounts={maskAmounts}
                            />
                            <span className="spreadsheet-muted">{t("sheet-monthly-suffix")}</span>
                          </>
                        ) : (
                          <span className="spreadsheet-muted">{dash}</span>
                        )}
                      </td>
                    );
                  }
                  // The trailing spacer covers every visible column after the last total.
                  if (index === trailingStartIndex) {
                    return (
                      <td
                        key={colId}
                        colSpan={Math.max(1, cols.visibleCount - trailingStartIndex)}
                      />
                    );
                  }
                  return index > trailingStartIndex ? null : <td key={colId} />;
                })}
              </tr>
            </tfoot>
          )}
        </table>
      </SpreadsheetScrollFrame>
    </div>
  );
});
