import { memo, useCallback, useMemo, useState, type CSSProperties } from "react";
import { useI18n } from "@/i18n/I18nProvider";
import { defaultCurrencyScale, getCachedCollator } from "@/i18n/format";
import type { StaticMessageId } from "@/i18n/keys";
import { isLockedIpcError, normalizeIpcError, type CaiShenClient } from "@/ipc/client";
import type {
  AccountRowDto,
  LoanRowDto,
  MinorUnitsString,
  PropertyRowDto,
  VehicleRowDto,
} from "@/ipc/types";
import type { BannerMessage } from "../StatusBanner";
import { ClosedBadge, isClosedOnDate } from "../StatusFilterBar";
import {
  buildAccountContextMenuEntries,
  copyPlainText,
  useContextMenu,
  type ContextMenuEntry,
} from "../ContextMenu";
import { formatBpsPercent, ownerAccentColor } from "../formHelpers";
import {
  InlineIntegerCell,
  InlineMoneyCell,
  InlineNotesCell,
  MaskedMoneyValue,
  QuickConfirmCell,
  SortableHeader,
  SpreadsheetScrollFrame,
  SpreadsheetToolbar,
  compareMinorUnits,
  compareNullableNumbers,
  compareStrings,
  isZeroMinorUnits,
  sumMinorUnits,
  useSheetSort,
} from "./SpreadsheetPrimitives";
import {
  closeInlineAccount,
  confirmInlineAccountUnchanged,
  localizeSheetCadence,
  openInlineLoginUrl,
  reopenInlineAccount,
  reportingAmountForAccount,
  saveInlineAccountBalance,
  saveInlineAccountNotes,
} from "./sheetActions";

const PROPERTY_KIND_KEYS: Record<string, StaticMessageId> = {
  primary_residence: "prop-kind-primary-residence",
  rental: "prop-kind-rental",
  land: "prop-kind-land",
  other: "prop-kind-other",
};

type PropSortCol =
  | "property"
  | "type"
  | "owner"
  | "value"
  | "loan"
  | "equity"
  | "notes"
  | "status";

export interface PropertiesSpreadsheetProps {
  client: CaiShenClient;
  rows: readonly PropertyRowDto[];
  today: string;
  reportingCurrency: string;
  reportingScale: number;
  maskAmounts?: boolean;
  enterAdvancesRow?: boolean;
  showZeroBalances?: boolean;
  onDataUpdated: () => Promise<void>;
  onLockedError: () => void;
  onBanner?: (banner: BannerMessage | null) => void;
  onEditProperty?: (row: PropertyRowDto) => void;
  onDeleteProperty?: (row: PropertyRowDto) => void | Promise<void>;
}

export const PropertiesSpreadsheet = memo(function PropertiesSpreadsheet({
  client,
  rows,
  today,
  reportingCurrency,
  reportingScale,
  maskAmounts = false,
  enterAdvancesRow = true,
  showZeroBalances = true,
  onDataUpdated,
  onLockedError,
  onBanner,
  onEditProperty,
  onDeleteProperty,
}: PropertiesSpreadsheetProps) {
  const { locale, t, formatError, formatMoney } = useI18n();
  const { openContextMenu } = useContextMenu();
  const [query, setQuery] = useState("");
  const { sortCol, sortDir, toggleSort } = useSheetSort<PropSortCol>("property");
  const collator = useMemo(() => getCachedCollator(locale), [locale]);
  const dash = t("balance-unknown-dash");

  const savePropertyVal = useCallback(
    async (prop: PropertyRowDto, nextMinor: MinorUnitsString | null) => {
      try {
        await client.savePropertyValue({
          property_id: prop.id,
          expected_version: prop.version,
          amount_minor: nextMinor,
          as_of: today,
        });
        await onDataUpdated();
      } catch (err) {
        if (isLockedIpcError(err)) {
          onLockedError();
        } else {
          onBanner?.({ kind: "error", text: formatError(normalizeIpcError(err).code) });
        }
        throw err;
      }
    },
    [client, formatError, onBanner, onDataUpdated, onLockedError, today],
  );

  const savePropertyNotes = useCallback(
    async (prop: PropertyRowDto, nextNotes: string | null) => {
      const primaryOwnerId = prop.owner_ids[0];
      if (!primaryOwnerId) {
        return;
      }
      try {
        await client.updateProperty({
          id: prop.id,
          expected_version: prop.version,
          nickname: prop.nickname,
          kind: prop.kind,
          street: prop.street ?? null,
          locality: prop.locality ?? null,
          region: prop.region ?? null,
          postal_code: prop.postal_code ?? null,
          country: prop.country ?? null,
          primary_owner_id: primaryOwnerId,
          additional_owner_ids: prop.owner_ids.slice(1),
          acquired_on: prop.acquired_on ?? null,
          closed_on: prop.closed_on ?? null,
          value_basis: prop.value_basis ?? null,
          hoa_amount_minor: prop.hoa_amount_minor ?? null,
          hoa_cadence: prop.hoa_cadence ?? null,
          property_tax_amount_minor: prop.property_tax_amount_minor ?? null,
          property_tax_cadence: prop.property_tax_cadence ?? null,
          linked_loan_id: prop.linked_loan_id ?? null,
          linked_policy_id: prop.linked_policy_id ?? null,
          bucket: prop.bucket,
          counts_toward_net_worth: prop.counts_toward_net_worth,
          business: prop.business,
          notes: nextNotes,
        });
        await onDataUpdated();
      } catch (err) {
        if (isLockedIpcError(err)) {
          onLockedError();
        } else {
          onBanner?.({ kind: "error", text: formatError(normalizeIpcError(err).code) });
        }
        throw err;
      }
    },
    [client, formatError, onBanner, onDataUpdated, onLockedError],
  );

  const { visibleRows, hiddenZeroCount } = useMemo(() => {
    const q = query.trim().toLowerCase();
    let zeroHidden = 0;
    const filtered: PropertyRowDto[] = [];

    for (const row of rows) {
      if (!showZeroBalances && isZeroMinorUnits(row.value_minor)) {
        zeroHidden += 1;
        continue;
      }
      if (q) {
        const hay = [
          row.nickname,
          row.kind,
          row.owner_names.join(" "),
          row.street ?? "",
          row.locality ?? "",
          row.linked_loan_name ?? "",
          row.notes ?? "",
        ]
          .join(" ")
          .toLowerCase();
        if (!hay.includes(q)) {
          continue;
        }
      }
      filtered.push(row);
    }

    const dir = sortDir === "asc" ? 1 : -1;
    filtered.sort((a, b) => {
      let cmp = 0;
      switch (sortCol) {
        case "property":
          cmp = compareStrings(a.nickname, b.nickname, collator);
          break;
        case "type":
          cmp = compareStrings(a.kind, b.kind, collator);
          break;
        case "owner":
          cmp = compareStrings(
            a.owner_names.join(", "),
            b.owner_names.join(", "),
            collator,
          );
          break;
        case "value":
          cmp = compareMinorUnits(a.value_minor, b.value_minor);
          break;
        case "loan":
          cmp = compareMinorUnits(a.linked_loan_balance_minor, b.linked_loan_balance_minor);
          break;
        case "equity":
          cmp = compareMinorUnits(a.equity_minor, b.equity_minor);
          break;
        case "notes":
          cmp = compareStrings(a.notes, b.notes, collator);
          break;
        case "status":
          cmp =
            Number(isClosedOnDate(a.closed_on, today)) -
            Number(isClosedOnDate(b.closed_on, today));
          break;
      }
      if (cmp === 0) {
        cmp = compareStrings(a.nickname, b.nickname, collator);
      }
      return cmp * dir;
    });

    return { visibleRows: filtered, hiddenZeroCount: zeroHidden };
  }, [collator, query, rows, showZeroBalances, sortCol, sortDir, today]);

  const totals = useMemo(
    () => ({
      valueMinor: sumMinorUnits(visibleRows.map((r) => r.value_minor)),
      loanMinor: sumMinorUnits(visibleRows.map((r) => r.linked_loan_balance_minor)),
      equityMinor: sumMinorUnits(visibleRows.map((r) => r.equity_minor)),
    }),
    [visibleRows],
  );

  return (
    <div className="spreadsheet-section" data-testid="properties-spreadsheet">
      <SpreadsheetToolbar
        query={query}
        onQueryChange={setQuery}
        rowCount={visibleRows.length}
        totalCount={rows.length - hiddenZeroCount}
        hideZeroActive={!showZeroBalances}
        hiddenZeroCount={hiddenZeroCount}
        testId="properties-sheet-toolbar"
      />
      <SpreadsheetScrollFrame>
        <table className="spreadsheet-table" data-spreadsheet-table="properties">
          <thead>
            <tr>
              <SortableHeader column="property" label={t("sheet-col-property")} activeCol={sortCol} direction={sortDir} onSort={toggleSort} className="spreadsheet-col-sticky" />
              <SortableHeader column="type" label={t("sheet-col-type")} activeCol={sortCol} direction={sortDir} onSort={toggleSort} />
              <SortableHeader column="owner" label={t("sheet-col-owner")} activeCol={sortCol} direction={sortDir} onSort={toggleSort} />
              <SortableHeader column="value" label={t("sheet-col-value")} activeCol={sortCol} direction={sortDir} onSort={toggleSort} numeric />
              <SortableHeader column="loan" label={t("sheet-col-linked-loan")} activeCol={sortCol} direction={sortDir} onSort={toggleSort} numeric />
              <SortableHeader column="equity" label={t("sheet-col-equity")} activeCol={sortCol} direction={sortDir} onSort={toggleSort} numeric />
              <SortableHeader column="notes" label={t("sheet-col-notes")} activeCol={sortCol} direction={sortDir} onSort={toggleSort} />
              <SortableHeader column="status" label={t("sheet-col-status")} activeCol={sortCol} direction={sortDir} onSort={toggleSort} />
            </tr>
          </thead>
          <tbody>
            {visibleRows.length === 0 ? (
              <tr>
                <td colSpan={8} className="spreadsheet-empty-cell">
                  {t("sheet-empty")}
                </td>
              </tr>
            ) : (
              visibleRows.map((row, idx) => {
                const closed = isClosedOnDate(row.closed_on, today);
                const accent = ownerAccentColor(row.is_joint, row.primary_owner_color);
                const kindKey = PROPERTY_KIND_KEYS[row.kind];
                const kindLabel = kindKey ? t(kindKey) : row.kind;

                return (
                  <tr
                    key={row.id}
                    className={
                      closed
                        ? "spreadsheet-row row-owner-bar spreadsheet-row--closed"
                        : "spreadsheet-row row-owner-bar"
                    }
                    style={{ "--owner-accent": accent } as CSSProperties}
                    data-testid={`prop-sheet-row-${row.id}`}
                    onContextMenu={(e) => {
                      const entries: ContextMenuEntry[] = [];
                      if (onEditProperty) {
                        entries.push({
                          id: "edit",
                          label: t("ctx-edit"),
                          onSelect: () => onEditProperty(row),
                        });
                      }
                      entries.push({
                        id: "copy",
                        label: t("ctx-copy"),
                        onSelect: () => {
                          void copyPlainText(
                            `${row.nickname}: ${formatMoney(row.value_minor, reportingCurrency, reportingScale)}`,
                          );
                        },
                      });
                      if (onDeleteProperty) {
                        entries.push({ id: "div-del", kind: "divider" });
                        entries.push({
                          id: "delete",
                          label: t("ctx-delete"),
                          danger: true,
                          onSelect: () => onDeleteProperty(row),
                        });
                      }
                      openContextMenu(e, entries);
                    }}
                  >
                    <td className="spreadsheet-col-sticky spreadsheet-cell-name">
                      <button
                        type="button"
                        className="spreadsheet-link-btn"
                        title={t("sheet-edit-row")}
                        onClick={() => onEditProperty?.(row)}
                      >
                        <span className="spreadsheet-name-text">{row.nickname}</span>
                      </button>
                    </td>
                    <td className="spreadsheet-cell-nowrap">{kindLabel}</td>
                    <td className="spreadsheet-cell-nowrap">
                      <span className="spreadsheet-owner-cell">
                        <span
                          className="owner-dot"
                          style={{ background: accent }}
                          aria-hidden="true"
                        />
                        <span>{row.owner_names.join(", ") || dash}</span>
                      </span>
                    </td>
                    <td className="spreadsheet-td--editable spreadsheet-td--num">
                      <InlineMoneyCell
                        valueMinor={row.value_minor}
                        currency={reportingCurrency}
                        scale={reportingScale}
                        ariaLabel={`${row.nickname} ${t("sheet-col-value")}`}
                        maskAmounts={maskAmounts}
                        enterAdvancesRow={enterAdvancesRow}
                        sheetCol="value"
                        rowIndex={idx}
                        testId={`prop-sheet-value-${row.id}`}
                        onSave={(nextMinor) => savePropertyVal(row, nextMinor)}
                      />
                    </td>
                    <td className="spreadsheet-td--num">
                      {row.linked_loan_name ? (
                        <span className="spreadsheet-loan-pair">
                          <span className="spreadsheet-sub-meta">{row.linked_loan_name}</span>
                          <MaskedMoneyValue
                            valueMinor={row.linked_loan_balance_minor}
                            currency={reportingCurrency}
                            scale={reportingScale}
                            maskAmounts={maskAmounts}
                          />
                        </span>
                      ) : (
                        <span className="spreadsheet-muted">{dash}</span>
                      )}
                    </td>
                    <td className="spreadsheet-td--num">
                      <MaskedMoneyValue
                        valueMinor={row.equity_minor}
                        currency={reportingCurrency}
                        scale={reportingScale}
                        maskAmounts={maskAmounts}
                      />
                    </td>
                    <td className="spreadsheet-td--editable">
                      <InlineNotesCell
                        value={row.notes}
                        ariaLabel={`${row.nickname} ${t("sheet-col-notes")}`}
                        enterAdvancesRow={enterAdvancesRow}
                        sheetCol="notes"
                        rowIndex={idx}
                        testId={`prop-sheet-notes-${row.id}`}
                        onSave={(nextNotes) => savePropertyNotes(row, nextNotes)}
                      />
                    </td>
                    <td className="spreadsheet-cell-nowrap">
                      {closed ? (
                        <ClosedBadge closedOn={row.closed_on} compact />
                      ) : (
                        <span className="badge badge--fresh">
                          {t("status-filter-open")}
                        </span>
                      )}
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
          {visibleRows.length > 0 && (
            <tfoot>
              <tr className="spreadsheet-totals-row" data-testid="prop-sheet-totals">
                <td className="spreadsheet-col-sticky" colSpan={3}>
                  <strong>{t("sheet-totals")}</strong>
                </td>
                <td className="spreadsheet-td--num">
                  <MaskedMoneyValue
                    valueMinor={totals.valueMinor}
                    currency={reportingCurrency}
                    scale={reportingScale}
                    maskAmounts={maskAmounts}
                  />
                </td>
                <td className="spreadsheet-td--num">
                  <MaskedMoneyValue
                    valueMinor={totals.loanMinor}
                    currency={reportingCurrency}
                    scale={reportingScale}
                    maskAmounts={maskAmounts}
                  />
                </td>
                <td className="spreadsheet-td--num">
                  <MaskedMoneyValue
                    valueMinor={totals.equityMinor}
                    currency={reportingCurrency}
                    scale={reportingScale}
                    maskAmounts={maskAmounts}
                  />
                </td>
                <td colSpan={2} />
              </tr>
            </tfoot>
          )}
        </table>
      </SpreadsheetScrollFrame>
    </div>
  );
});

type VehSortCol =
  | "vehicle"
  | "owner"
  | "odometer"
  | "value"
  | "warranties"
  | "notes";

export interface VehiclesSpreadsheetProps {
  client: CaiShenClient;
  rows: readonly VehicleRowDto[];
  today: string;
  reportingCurrency: string;
  reportingScale: number;
  maskAmounts?: boolean;
  enterAdvancesRow?: boolean;
  showZeroBalances?: boolean;
  onDataUpdated: () => Promise<void>;
  onLockedError: () => void;
  onBanner?: (banner: BannerMessage | null) => void;
  onEditVehicle?: (row: VehicleRowDto) => void;
  onDeleteVehicle?: (row: VehicleRowDto) => void | Promise<void>;
}

export const VehiclesSpreadsheet = memo(function VehiclesSpreadsheet({
  client,
  rows,
  today,
  reportingCurrency,
  reportingScale,
  maskAmounts = false,
  enterAdvancesRow = true,
  showZeroBalances = true,
  onDataUpdated,
  onLockedError,
  onBanner,
  onEditVehicle,
  onDeleteVehicle,
}: VehiclesSpreadsheetProps) {
  const { locale, t, formatDate, formatError, formatMoney } = useI18n();
  const { openContextMenu } = useContextMenu();
  const [query, setQuery] = useState("");
  const { sortCol, sortDir, toggleSort } = useSheetSort<VehSortCol>("vehicle");
  const collator = useMemo(() => getCachedCollator(locale), [locale]);
  const dash = t("balance-unknown-dash");

  const saveVehicleVal = useCallback(
    async (veh: VehicleRowDto, nextMinor: MinorUnitsString | null) => {
      try {
        await client.saveVehicleValue({
          vehicle_id: veh.id,
          expected_version: veh.version,
          amount_minor: nextMinor,
          as_of: today,
        });
        await onDataUpdated();
      } catch (err) {
        if (isLockedIpcError(err)) {
          onLockedError();
        } else {
          onBanner?.({ kind: "error", text: formatError(normalizeIpcError(err).code) });
        }
        throw err;
      }
    },
    [client, formatError, onBanner, onDataUpdated, onLockedError, today],
  );

  const saveVehicleOdometer = useCallback(
    async (veh: VehicleRowDto, nextMilesStr: string | null) => {
      if (!nextMilesStr) {
        return;
      }
      const miles = Number(nextMilesStr);
      if (!Number.isSafeInteger(miles) || miles < 0) {
        return;
      }
      try {
        await client.addVehicleOdometer({
          vehicle_id: veh.id,
          miles,
          as_of: today,
        });
        await onDataUpdated();
      } catch (err) {
        if (isLockedIpcError(err)) {
          onLockedError();
        } else {
          onBanner?.({ kind: "error", text: formatError(normalizeIpcError(err).code) });
        }
        throw err;
      }
    },
    [client, formatError, onBanner, onDataUpdated, onLockedError, today],
  );

  const saveVehicleNotes = useCallback(
    async (veh: VehicleRowDto, nextNotes: string | null) => {
      try {
        await client.updateVehicle({
          id: veh.id,
          expected_version: veh.version,
          nickname: veh.nickname,
          year: veh.year ?? null,
          make: veh.make ?? null,
          model: veh.model ?? null,
          vin_last: veh.vin_last ?? null,
          plate: veh.plate ?? null,
          plate_region: veh.plate_region ?? null,
          owner_person_id: veh.owner_person_id,
          bucket: veh.bucket,
          counts_toward_net_worth: veh.counts_toward_net_worth,
          business: veh.business,
          notes: nextNotes,
        });
        await onDataUpdated();
      } catch (err) {
        if (isLockedIpcError(err)) {
          onLockedError();
        } else {
          onBanner?.({ kind: "error", text: formatError(normalizeIpcError(err).code) });
        }
        throw err;
      }
    },
    [client, formatError, onBanner, onDataUpdated, onLockedError],
  );

  const { visibleRows, hiddenZeroCount } = useMemo(() => {
    const q = query.trim().toLowerCase();
    let zeroHidden = 0;
    const filtered: VehicleRowDto[] = [];

    for (const row of rows) {
      if (!showZeroBalances && isZeroMinorUnits(row.value_minor)) {
        zeroHidden += 1;
        continue;
      }
      if (q) {
        const hay = [
          row.nickname,
          row.year != null ? String(row.year) : "",
          row.make ?? "",
          row.model ?? "",
          row.plate ?? "",
          row.owner_name,
          row.notes ?? "",
        ]
          .join(" ")
          .toLowerCase();
        if (!hay.includes(q)) {
          continue;
        }
      }
      filtered.push(row);
    }

    const dir = sortDir === "asc" ? 1 : -1;
    filtered.sort((a, b) => {
      let cmp = 0;
      switch (sortCol) {
        case "vehicle":
          cmp = compareStrings(a.nickname, b.nickname, collator);
          break;
        case "owner":
          cmp = compareStrings(a.owner_name, b.owner_name, collator);
          break;
        case "odometer":
          cmp = compareNullableNumbers(a.current_odometer_miles, b.current_odometer_miles);
          break;
        case "value":
          cmp = compareMinorUnits(a.value_minor, b.value_minor);
          break;
        case "warranties":
          cmp = a.warranties.length - b.warranties.length;
          break;
        case "notes":
          cmp = compareStrings(a.notes, b.notes, collator);
          break;
      }
      if (cmp === 0) {
        cmp = compareStrings(a.nickname, b.nickname, collator);
      }
      return cmp * dir;
    });

    return { visibleRows: filtered, hiddenZeroCount: zeroHidden };
  }, [collator, query, rows, showZeroBalances, sortCol, sortDir]);

  const totalValueMinor = useMemo(
    () => sumMinorUnits(visibleRows.map((r) => r.value_minor)),
    [visibleRows],
  );

  return (
    <div className="spreadsheet-section" data-testid="vehicles-spreadsheet">
      <SpreadsheetToolbar
        query={query}
        onQueryChange={setQuery}
        rowCount={visibleRows.length}
        totalCount={rows.length - hiddenZeroCount}
        hideZeroActive={!showZeroBalances}
        hiddenZeroCount={hiddenZeroCount}
        testId="vehicles-sheet-toolbar"
      />
      <SpreadsheetScrollFrame>
        <table className="spreadsheet-table" data-spreadsheet-table="vehicles">
          <thead>
            <tr>
              <SortableHeader column="vehicle" label={t("sheet-col-vehicle")} activeCol={sortCol} direction={sortDir} onSort={toggleSort} className="spreadsheet-col-sticky" />
              <SortableHeader column="owner" label={t("sheet-col-owner")} activeCol={sortCol} direction={sortDir} onSort={toggleSort} />
              <SortableHeader column="odometer" label={t("sheet-col-odometer")} activeCol={sortCol} direction={sortDir} onSort={toggleSort} numeric />
              <SortableHeader column="value" label={t("sheet-col-value")} activeCol={sortCol} direction={sortDir} onSort={toggleSort} numeric />
              <SortableHeader column="warranties" label={t("sheet-col-warranties")} activeCol={sortCol} direction={sortDir} onSort={toggleSort} />
              <SortableHeader column="notes" label={t("sheet-col-notes")} activeCol={sortCol} direction={sortDir} onSort={toggleSort} />
            </tr>
          </thead>
          <tbody>
            {visibleRows.length === 0 ? (
              <tr>
                <td colSpan={6} className="spreadsheet-empty-cell">
                  {t("sheet-empty")}
                </td>
              </tr>
            ) : (
              visibleRows.map((row, idx) => {
                const accent = ownerAccentColor(false, row.owner_color);
                const ym = [row.year, row.make, row.model].filter(Boolean).join(" ");
                const warrantySummary =
                  row.warranties.length === 0
                    ? dash
                    : row.warranties
                        .map((w) =>
                          w.end_date ? `${w.name} (${formatDate(w.end_date)})` : w.name,
                        )
                        .join(", ");

                return (
                  <tr
                    key={row.id}
                    className="spreadsheet-row row-owner-bar"
                    style={{ "--owner-accent": accent } as CSSProperties}
                    data-testid={`veh-sheet-row-${row.id}`}
                    onContextMenu={(e) => {
                      const entries: ContextMenuEntry[] = [];
                      if (onEditVehicle) {
                        entries.push({
                          id: "edit",
                          label: t("ctx-edit"),
                          onSelect: () => onEditVehicle(row),
                        });
                      }
                      entries.push({
                        id: "copy",
                        label: t("ctx-copy"),
                        onSelect: () => {
                          void copyPlainText(
                            `${row.nickname}: ${formatMoney(row.value_minor, reportingCurrency, reportingScale)}`,
                          );
                        },
                      });
                      if (onDeleteVehicle) {
                        entries.push({ id: "div-del", kind: "divider" });
                        entries.push({
                          id: "delete",
                          label: t("ctx-delete"),
                          danger: true,
                          onSelect: () => onDeleteVehicle(row),
                        });
                      }
                      openContextMenu(e, entries);
                    }}
                  >
                    <td className="spreadsheet-col-sticky spreadsheet-cell-name">
                      <button
                        type="button"
                        className="spreadsheet-link-btn"
                        title={t("sheet-edit-row")}
                        onClick={() => onEditVehicle?.(row)}
                      >
                        <span className="spreadsheet-name-text">{row.nickname}</span>
                        {ym && <span className="spreadsheet-sub-meta">{ym}</span>}
                      </button>
                    </td>
                    <td className="spreadsheet-cell-nowrap">
                      <span className="spreadsheet-owner-cell">
                        <span
                          className="owner-dot"
                          style={{ background: accent }}
                          aria-hidden="true"
                        />
                        <span>{row.owner_name || dash}</span>
                      </span>
                    </td>
                    <td className="spreadsheet-td--editable spreadsheet-td--num">
                      <InlineIntegerCell
                        value={row.current_odometer_miles}
                        mode="nonneg-int"
                        allowEmpty={false}
                        ariaLabel={`${row.nickname} ${t("sheet-col-odometer")}`}
                        enterAdvancesRow={enterAdvancesRow}
                        sheetCol="odometer"
                        rowIndex={idx}
                        testId={`veh-sheet-odometer-${row.id}`}
                        onSave={(nextMiles) => saveVehicleOdometer(row, nextMiles)}
                      />
                    </td>
                    <td className="spreadsheet-td--editable spreadsheet-td--num">
                      <InlineMoneyCell
                        valueMinor={row.value_minor}
                        currency={reportingCurrency}
                        scale={reportingScale}
                        ariaLabel={`${row.nickname} ${t("sheet-col-value")}`}
                        maskAmounts={maskAmounts}
                        enterAdvancesRow={enterAdvancesRow}
                        sheetCol="value"
                        rowIndex={idx}
                        testId={`veh-sheet-value-${row.id}`}
                        onSave={(nextMinor) => saveVehicleVal(row, nextMinor)}
                      />
                    </td>
                    <td className="spreadsheet-cell-truncate" title={warrantySummary}>
                      {warrantySummary}
                    </td>
                    <td className="spreadsheet-td--editable">
                      <InlineNotesCell
                        value={row.notes}
                        ariaLabel={`${row.nickname} ${t("sheet-col-notes")}`}
                        enterAdvancesRow={enterAdvancesRow}
                        sheetCol="notes"
                        rowIndex={idx}
                        testId={`veh-sheet-notes-${row.id}`}
                        onSave={(nextNotes) => saveVehicleNotes(row, nextNotes)}
                      />
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
          {visibleRows.length > 0 && (
            <tfoot>
              <tr className="spreadsheet-totals-row" data-testid="veh-sheet-totals">
                <td className="spreadsheet-col-sticky" colSpan={3}>
                  <strong>{t("sheet-totals")}</strong>
                </td>
                <td className="spreadsheet-td--num">
                  <MaskedMoneyValue
                    valueMinor={totalValueMinor}
                    currency={reportingCurrency}
                    scale={reportingScale}
                    maskAmounts={maskAmounts}
                  />
                </td>
                <td colSpan={2} />
              </tr>
            </tfoot>
          )}
        </table>
      </SpreadsheetScrollFrame>
    </div>
  );
});

type LoanSortCol =
  | "account"
  | "owner"
  | "apr"
  | "payment"
  | "balance"
  | "linked"
  | "checked"
  | "notes"
  | "status";

export interface LoansSpreadsheetProps {
  client: CaiShenClient;
  rows: readonly LoanRowDto[];
  vehicles?: readonly VehicleRowDto[];
  today: string;
  reportingCurrency: string;
  reportingScale: number;
  maskAmounts?: boolean;
  enterAdvancesRow?: boolean;
  showZeroBalances?: boolean;
  onDataUpdated: () => Promise<void>;
  onLockedError: () => void;
  onBanner?: (banner: BannerMessage | null) => void;
  onSelectLoanRow?: (row: AccountRowDto) => void;
}

export const LoansSpreadsheet = memo(function LoansSpreadsheet({
  client,
  rows,
  vehicles,
  today,
  reportingCurrency,
  reportingScale,
  maskAmounts = false,
  enterAdvancesRow = true,
  showZeroBalances = true,
  onDataUpdated,
  onLockedError,
  onBanner,
  onSelectLoanRow,
}: LoansSpreadsheetProps) {
  const { locale, t, formatError, formatMoney } = useI18n();
  const { openContextMenu } = useContextMenu();
  const [query, setQuery] = useState("");
  const { sortCol, sortDir, toggleSort } = useSheetSort<LoanSortCol>("account");
  const collator = useMemo(() => getCachedCollator(locale), [locale]);
  const dash = t("balance-unknown-dash");

  const vehicleNameById = useMemo(() => {
    const map = new Map<number, string>();
    for (const v of vehicles ?? []) {
      map.set(v.id, v.nickname);
    }
    return map;
  }, [vehicles]);

  const mutationCtx = useMemo(
    () => ({
      client,
      today,
      onDataUpdated,
      onLockedError,
      onBanner,
      t,
      formatError,
    }),
    [client, formatError, onBanner, onDataUpdated, onLockedError, t, today],
  );

  const linkedAssetLabel = useCallback(
    (row: LoanRowDto): string => {
      if (row.linked_property_nickname) {
        return row.linked_property_nickname;
      }
      if (row.linked_vehicle_id != null) {
        return vehicleNameById.get(row.linked_vehicle_id) ?? `#${row.linked_vehicle_id}`;
      }
      return "";
    },
    [vehicleNameById],
  );

  const { visibleRows, hiddenZeroCount } = useMemo(() => {
    const q = query.trim().toLowerCase();
    let zeroHidden = 0;
    const filtered: LoanRowDto[] = [];

    for (const row of rows) {
      if (!showZeroBalances && isZeroMinorUnits(row.account.balance_minor)) {
        zeroHidden += 1;
        continue;
      }
      if (q) {
        const hay = [
          row.account.name,
          row.account.owner_names.join(" "),
          linkedAssetLabel(row),
          row.account.notes ?? "",
        ]
          .join(" ")
          .toLowerCase();
        if (!hay.includes(q)) {
          continue;
        }
      }
      filtered.push(row);
    }

    const dir = sortDir === "asc" ? 1 : -1;
    filtered.sort((a, b) => {
      let cmp = 0;
      switch (sortCol) {
        case "account":
          cmp = compareStrings(a.account.name, b.account.name, collator);
          break;
        case "owner":
          cmp = compareStrings(
            a.account.owner_names.join(", "),
            b.account.owner_names.join(", "),
            collator,
          );
          break;
        case "apr":
          cmp = compareNullableNumbers(a.interest_rate_bps, b.interest_rate_bps);
          break;
        case "payment":
          cmp = compareMinorUnits(a.payment_amount_minor, b.payment_amount_minor);
          break;
        case "balance":
          cmp = compareMinorUnits(a.account.balance_minor, b.account.balance_minor);
          break;
        case "linked":
          cmp = compareStrings(linkedAssetLabel(a), linkedAssetLabel(b), collator);
          break;
        case "checked":
          cmp = compareStrings(a.account.last_checked, b.account.last_checked, collator);
          break;
        case "notes":
          cmp = compareStrings(a.account.notes, b.account.notes, collator);
          break;
        case "status":
          cmp =
            Number(isClosedOnDate(a.account.closed_on, today)) -
            Number(isClosedOnDate(b.account.closed_on, today));
          break;
      }
      if (cmp === 0) {
        cmp = compareStrings(a.account.name, b.account.name, collator);
      }
      return cmp * dir;
    });

    return { visibleRows: filtered, hiddenZeroCount: zeroHidden };
  }, [collator, linkedAssetLabel, query, rows, showZeroBalances, sortCol, sortDir, today]);

  const totalBalanceMinor = useMemo(
    () =>
      sumMinorUnits(
        visibleRows.map((r) => reportingAmountForAccount(r.account, reportingCurrency)),
      ),
    [reportingCurrency, visibleRows],
  );

  return (
    <div className="spreadsheet-section" data-testid="loans-spreadsheet">
      <SpreadsheetToolbar
        query={query}
        onQueryChange={setQuery}
        rowCount={visibleRows.length}
        totalCount={rows.length - hiddenZeroCount}
        hideZeroActive={!showZeroBalances}
        hiddenZeroCount={hiddenZeroCount}
        testId="loans-sheet-toolbar"
      />
      <SpreadsheetScrollFrame>
        <table className="spreadsheet-table" data-spreadsheet-table="loans">
          <thead>
            <tr>
              <SortableHeader column="account" label={t("sheet-col-account")} activeCol={sortCol} direction={sortDir} onSort={toggleSort} className="spreadsheet-col-sticky" />
              <SortableHeader column="owner" label={t("sheet-col-owner")} activeCol={sortCol} direction={sortDir} onSort={toggleSort} />
              <SortableHeader column="apr" label={t("sheet-col-apr")} activeCol={sortCol} direction={sortDir} onSort={toggleSort} numeric />
              <SortableHeader column="payment" label={t("sheet-col-payment")} activeCol={sortCol} direction={sortDir} onSort={toggleSort} numeric />
              <SortableHeader column="balance" label={t("sheet-col-balance")} activeCol={sortCol} direction={sortDir} onSort={toggleSort} numeric />
              <SortableHeader column="linked" label={t("sheet-col-linked-asset")} activeCol={sortCol} direction={sortDir} onSort={toggleSort} />
              <SortableHeader column="checked" label={t("sheet-col-checked")} activeCol={sortCol} direction={sortDir} onSort={toggleSort} />
              <SortableHeader column="notes" label={t("sheet-col-notes")} activeCol={sortCol} direction={sortDir} onSort={toggleSort} />
              <SortableHeader column="status" label={t("sheet-col-status")} activeCol={sortCol} direction={sortDir} onSort={toggleSort} />
            </tr>
          </thead>
          <tbody>
            {visibleRows.length === 0 ? (
              <tr>
                <td colSpan={9} className="spreadsheet-empty-cell">
                  {t("sheet-empty")}
                </td>
              </tr>
            ) : (
              visibleRows.map((row, idx) => {
                const { account } = row;
                const scale = account.currency_scale ?? defaultCurrencyScale(account.currency);
                const closed = isClosedOnDate(account.closed_on, today);
                const accent = ownerAccentColor(account.is_joint, account.primary_owner_color);
                const aprDisplay = formatBpsPercent(row.interest_rate_bps) || dash;
                const linked = linkedAssetLabel(row);

                return (
                  <tr
                    key={account.id}
                    className={
                      closed
                        ? "spreadsheet-row row-owner-bar spreadsheet-row--closed"
                        : "spreadsheet-row row-owner-bar"
                    }
                    style={{ "--owner-accent": accent } as CSSProperties}
                    data-testid={`loan-sheet-row-${account.id}`}
                    onContextMenu={(e) =>
                      openContextMenu(
                        e,
                        buildAccountContextMenuEntries({
                          account,
                          today,
                          formatMoney,
                          t,
                          onConfirmUnchanged: () =>
                            confirmInlineAccountUnchanged(mutationCtx, account),
                          onClearBalance: () =>
                            saveInlineAccountBalance(mutationCtx, account, null),
                          onOpenDetails: onSelectLoanRow
                            ? () => onSelectLoanRow(account)
                            : undefined,
                          onOpenLogin: (url) => openInlineLoginUrl(mutationCtx, url),
                          onCloseAccount: () => closeInlineAccount(mutationCtx, account),
                          onReopenAccount: () => reopenInlineAccount(mutationCtx, account),
                        }),
                      )
                    }
                  >
                    <td className="spreadsheet-col-sticky spreadsheet-cell-name">
                      <button
                        type="button"
                        className="spreadsheet-link-btn"
                        title={t("sheet-edit-row")}
                        onClick={() => onSelectLoanRow?.(account)}
                      >
                        <span className="spreadsheet-name-text">{account.name}</span>
                      </button>
                    </td>
                    <td className="spreadsheet-cell-nowrap">
                      <span className="spreadsheet-owner-cell">
                        <span
                          className="owner-dot"
                          style={{ background: accent }}
                          aria-hidden="true"
                        />
                        <span>{account.owner_names.join(", ") || dash}</span>
                      </span>
                    </td>
                    <td className="spreadsheet-td--num mono-num">{aprDisplay}</td>
                    <td className="spreadsheet-td--num">
                      {row.payment_amount_minor ? (
                        <span className="spreadsheet-loan-pair">
                          <MaskedMoneyValue
                            valueMinor={row.payment_amount_minor}
                            currency={account.currency}
                            scale={scale}
                            maskAmounts={maskAmounts}
                          />
                          {row.payment_cadence && (
                            <span className="spreadsheet-sub-meta">
                              {localizeSheetCadence(row.payment_cadence, t)}
                            </span>
                          )}
                        </span>
                      ) : (
                        <span className="spreadsheet-muted">{dash}</span>
                      )}
                    </td>
                    <td className="spreadsheet-td--editable spreadsheet-td--num">
                      <InlineMoneyCell
                        valueMinor={account.balance_minor}
                        currency={account.currency}
                        scale={scale}
                        ariaLabel={`${account.name} ${t("sheet-col-balance")}`}
                        maskAmounts={maskAmounts}
                        enterAdvancesRow={enterAdvancesRow}
                        sheetCol="balance"
                        rowIndex={idx}
                        testId={`loan-sheet-balance-${account.id}`}
                        onSave={(nextMinor) =>
                          saveInlineAccountBalance(mutationCtx, account, nextMinor)
                        }
                      />
                    </td>
                    <td className="spreadsheet-cell-nowrap">
                      {linked || <span className="spreadsheet-muted">{dash}</span>}
                    </td>
                    <td className="spreadsheet-td--compact">
                      <QuickConfirmCell
                        lastChecked={account.last_checked}
                        staleness={account.staleness}
                        itemLabel={account.name}
                        testId={`loan-sheet-confirm-${account.id}`}
                        onConfirm={() => confirmInlineAccountUnchanged(mutationCtx, account)}
                      />
                    </td>
                    <td className="spreadsheet-td--editable">
                      <InlineNotesCell
                        value={account.notes}
                        ariaLabel={`${account.name} ${t("sheet-col-notes")}`}
                        enterAdvancesRow={enterAdvancesRow}
                        sheetCol="notes"
                        rowIndex={idx}
                        testId={`loan-sheet-notes-${account.id}`}
                        onSave={(nextNotes) =>
                          saveInlineAccountNotes(mutationCtx, account, nextNotes)
                        }
                      />
                    </td>
                    <td className="spreadsheet-cell-nowrap">
                      {closed ? (
                        <ClosedBadge closedOn={account.closed_on} compact />
                      ) : (
                        <span className="badge badge--fresh">
                          {t("status-filter-open")}
                        </span>
                      )}
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
          {visibleRows.length > 0 && (
            <tfoot>
              <tr className="spreadsheet-totals-row" data-testid="loan-sheet-totals">
                <td className="spreadsheet-col-sticky" colSpan={4}>
                  <strong>{t("sheet-totals")}</strong>
                </td>
                <td className="spreadsheet-td--num">
                  <MaskedMoneyValue
                    valueMinor={totalBalanceMinor}
                    currency={reportingCurrency}
                    scale={reportingScale}
                    maskAmounts={maskAmounts}
                  />
                </td>
                <td colSpan={4} />
              </tr>
            </tfoot>
          )}
        </table>
      </SpreadsheetScrollFrame>
    </div>
  );
});

export interface AssetsPropertySpreadsheetProps {
  client: CaiShenClient;
  tab: "properties" | "vehicles" | "loans";
  properties: readonly PropertyRowDto[];
  vehicles: readonly VehicleRowDto[];
  loans: readonly LoanRowDto[];
  today: string;
  reportingCurrency: string;
  reportingScale: number;
  maskAmounts?: boolean;
  enterAdvancesRow?: boolean;
  showZeroBalances?: boolean;
  onDataUpdated: () => Promise<void>;
  onLockedError: () => void;
  onBanner?: (banner: BannerMessage | null) => void;
  onEditProperty?: (row: PropertyRowDto) => void;
  onDeleteProperty?: (row: PropertyRowDto) => void | Promise<void>;
  onEditVehicle?: (row: VehicleRowDto) => void;
  onDeleteVehicle?: (row: VehicleRowDto) => void | Promise<void>;
  onSelectLoanRow?: (row: AccountRowDto) => void;
}

export const AssetsPropertySpreadsheet = memo(function AssetsPropertySpreadsheet({
  client,
  tab,
  properties,
  vehicles,
  loans,
  today,
  reportingCurrency,
  reportingScale,
  maskAmounts = false,
  enterAdvancesRow = true,
  showZeroBalances = true,
  onDataUpdated,
  onLockedError,
  onBanner,
  onEditProperty,
  onDeleteProperty,
  onEditVehicle,
  onDeleteVehicle,
  onSelectLoanRow,
}: AssetsPropertySpreadsheetProps) {
  if (tab === "vehicles") {
    return (
      <VehiclesSpreadsheet
        client={client}
        rows={vehicles}
        today={today}
        reportingCurrency={reportingCurrency}
        reportingScale={reportingScale}
        maskAmounts={maskAmounts}
        enterAdvancesRow={enterAdvancesRow}
        showZeroBalances={showZeroBalances}
        onDataUpdated={onDataUpdated}
        onLockedError={onLockedError}
        onBanner={onBanner}
        onEditVehicle={onEditVehicle}
        onDeleteVehicle={onDeleteVehicle}
      />
    );
  }
  if (tab === "loans") {
    return (
      <LoansSpreadsheet
        client={client}
        rows={loans}
        vehicles={vehicles}
        today={today}
        reportingCurrency={reportingCurrency}
        reportingScale={reportingScale}
        maskAmounts={maskAmounts}
        enterAdvancesRow={enterAdvancesRow}
        showZeroBalances={showZeroBalances}
        onDataUpdated={onDataUpdated}
        onLockedError={onLockedError}
        onBanner={onBanner}
        onSelectLoanRow={onSelectLoanRow}
      />
    );
  }
  return (
    <PropertiesSpreadsheet
      client={client}
      rows={properties}
      today={today}
      reportingCurrency={reportingCurrency}
      reportingScale={reportingScale}
      maskAmounts={maskAmounts}
      enterAdvancesRow={enterAdvancesRow}
      showZeroBalances={showZeroBalances}
      onDataUpdated={onDataUpdated}
      onLockedError={onLockedError}
      onBanner={onBanner}
      onEditProperty={onEditProperty}
      onDeleteProperty={onDeleteProperty}
    />
  );
});
