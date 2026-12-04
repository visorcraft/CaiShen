import { LedgerWriteButton } from "../LedgerWriteControls";
import { memo, useCallback, useMemo, useState, type CSSProperties, type ReactNode } from "react";
import { useI18n } from "@/i18n/I18nProvider";
import { formatInteger, getCachedCollator, parseStrictBigInt } from "@/i18n/format";
import type { StaticMessageId } from "@/i18n/keys";
import {
  isConflictIpcError,
  isLockedIpcError,
  isStaleSessionError,
  normalizeIpcError,
  type CaiShenClient,
} from "@/ipc/client";
import type { LoyaltyProgramDto } from "@/ipc/types";
import type { BannerMessage } from "../StatusBanner";
import { copyPlainText, useContextMenu, type ContextMenuEntry } from "../ContextMenu";
import { LoyaltyExpiryCountdownPill } from "../LoyaltyExpiryCountdownPill";
import { MaskedValue } from "../MaskedValue";
import { leadingSpan, useTableColumns, type TableColumnDef } from "../TableColumns";
import { ownerAccentColor } from "../formHelpers";
import {
  InlineIntegerCell,
  InlineNotesCell,
  SortableHeader,
  SpreadsheetScrollFrame,
  SpreadsheetToolbar,
  compareMinorUnits,
  compareStrings,
  isZeroMinorUnits,
  useSheetSort,
} from "./SpreadsheetPrimitives";

const LOYALTY_KIND_KEYS: Record<string, StaticMessageId> = {
  card_program: "loy-kind-card-program",
  airline: "loy-kind-airline",
  hotel: "loy-kind-hotel",
  other: "loy-kind-other",
};

type LoyaltySortCol =
  | "program"
  | "owner"
  | "kind"
  | "balance"
  | "unit"
  | "expiration"
  | "notes";

/** Exportable columns in `buildTsv` order. */
const TSV_COLUMN_IDS = [
  "program",
  "owner",
  "kind",
  "balance",
  "unit",
  "expiration",
  "notes",
] as const satisfies readonly LoyaltySortCol[];

export interface LoyaltySpreadsheetProps {
  client: CaiShenClient;
  rows: readonly LoyaltyProgramDto[];
  today: string;
  maskAmounts?: boolean;
  lockEpoch?: number;
  enterAdvancesRow?: boolean;
  showZeroBalances?: boolean;
  emptyMessage?: string;
  emptyAction?: ReactNode;
  onDataUpdated: () => Promise<void>;
  onLockedError: () => void;
  onBanner?: (banner: BannerMessage | null) => void;
  onEditProgram?: (program: LoyaltyProgramDto) => void;
  onDeleteProgram?: (id: number) => void | Promise<void>;
}

export const LoyaltySpreadsheet = memo(function LoyaltySpreadsheet({
  client,
  rows,
  today,
  maskAmounts = false,
  lockEpoch = 0,
  enterAdvancesRow = true,
  showZeroBalances = true,
  emptyMessage,
  emptyAction,
  onDataUpdated,
  onLockedError,
  onBanner,
  onEditProgram,
  onDeleteProgram,
}: LoyaltySpreadsheetProps) {
  const { locale, t, formatDate, formatError } = useI18n();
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
  const { sortCol, sortDir, toggleSort } = useSheetSort<LoyaltySortCol>("program");
  const collator = useMemo(() => getCachedCollator(locale), [locale]);
  const dash = t("balance-unknown-dash");
  const columns = useMemo<readonly TableColumnDef[]>(
    () => [
      { id: "program", label: t("sheet-col-program"), locked: true },
      { id: "owner", label: t("sheet-col-owner") },
      { id: "kind", label: t("sheet-col-kind") },
      { id: "balance", label: t("sheet-col-balance") },
      { id: "unit", label: t("sheet-col-unit") },
      { id: "expiration", label: t("sheet-col-expiration") },
      { id: "notes", label: t("sheet-col-notes") },
      { id: "actions", label: t("sheet-col-actions"), locked: true },
    ],
    [t],
  );
  const cols = useTableColumns("loyalty", columns, lockEpoch);

  const saveBalance = useCallback(
    async (prog: LoyaltyProgramDto, nextPoints: string | null) => {
      try {
        await client.saveLoyaltyBalance({
          program_id: prog.id,
          expected_version: prog.version,
          balance: nextPoints,
          as_of: today,
        });
        await onDataUpdated();
      } catch (err) {
        if (isStaleSessionError(err)) {
          return false;
        }
        if (isLockedIpcError(err)) {
          onLockedError();
        } else if (isConflictIpcError(err)) {
          onBanner?.(null);
          await onDataUpdated();
          return false;
        } else {
          onBanner?.({ kind: "error", text: formatError(normalizeIpcError(err).code) });
        }
        throw err;
      }
    },
    [client, formatError, onBanner, onDataUpdated, onLockedError, today],
  );

  const saveNotes = useCallback(
    async (prog: LoyaltyProgramDto, nextNotes: string | null) => {
      const primaryOwnerId = prog.owners[0]?.person_id ?? prog.owner_ids[0];
      if (!primaryOwnerId) {
        return;
      }
      try {
        await client.updateLoyaltyProgram({
          id: prog.id,
          expected_version: prog.version,
          name: prog.name,
          kind: prog.kind,
          unit: prog.unit,
          primary_owner_id: primaryOwnerId,
          additional_owner_ids: prog.owner_ids.filter((id) => id !== primaryOwnerId),
          linked_account_ids: prog.linked_accounts.map((a) => a.account_id),
          expiration_policy: prog.expiration_policy ?? null,
          next_expiration_on: prog.next_expiration_on ?? null,
          next_expiration_amount: prog.next_expiration_amount ?? null,
          login_url: prog.login_url ?? null,
          login_username: prog.login_username ?? null,
          notes: nextNotes,
        });
        await onDataUpdated();
      } catch (err) {
        if (isStaleSessionError(err)) {
          return false;
        }
        if (isLockedIpcError(err)) {
          onLockedError();
        } else if (isConflictIpcError(err)) {
          onBanner?.(null);
          await onDataUpdated();
          return false;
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
    const filtered: LoyaltyProgramDto[] = [];

    for (const row of rows) {
      if (!showZeroBalances && isZeroMinorUnits(row.balance)) {
        zeroHidden += 1;
        continue;
      }
      if (q) {
        const hay = [
          row.name,
          row.kind,
          row.unit,
          row.owners.map((o) => o.preferred_name).join(" "),
          row.expiration_policy ?? "",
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
        case "program":
          cmp = compareStrings(a.name, b.name, collator);
          break;
        case "owner":
          cmp = compareStrings(
            a.owners.map((o) => o.preferred_name).join(", "),
            b.owners.map((o) => o.preferred_name).join(", "),
            collator,
          );
          break;
        case "kind":
          cmp = compareStrings(a.kind, b.kind, collator);
          break;
        case "balance":
          cmp = compareMinorUnits(a.balance, b.balance);
          break;
        case "unit":
          cmp = compareStrings(a.unit, b.unit, collator);
          break;
        case "expiration":
          cmp = compareStrings(a.next_expiration_on, b.next_expiration_on, collator);
          break;
        case "notes":
          cmp = compareStrings(a.notes, b.notes, collator);
          break;
      }
      if (cmp === 0) {
        cmp = compareStrings(a.name, b.name, collator);
      }
      return cmp * dir;
    });

    return { visibleRows: filtered, hiddenZeroCount: zeroHidden };
  }, [collator, query, rows, showZeroBalances, sortCol, sortDir]);

  const totalPoints = useMemo(() => {
    let sum = 0n;
    let knownCount = 0;
    for (const row of visibleRows) {
      if (row.balance === null || row.balance === undefined || row.balance.trim() === "") {
        continue;
      }
      const parsed = parseStrictBigInt(row.balance);
      if (parsed !== null) {
        sum += parsed;
        knownCount += 1;
      }
    }
    return knownCount > 0 ? sum.toString() : null;
  }, [visibleRows]);

  /** Visible columns before the first total column; the totals label spans them. */
  const totalsLabelSpan = leadingSpan(cols.visibleIds, ["balance"]);

  const buildTsv = useCallback(
    () => {
      const keep = TSV_COLUMN_IDS.map((colId) => cols.isVisible(colId));
      return {
        headers: [
          t("sheet-col-program"),
          t("sheet-col-owner"),
          t("sheet-col-kind"),
          t("sheet-col-balance"),
          t("sheet-col-unit"),
          t("sheet-col-expiration"),
          t("sheet-col-notes"),
        ].filter((_, index) => keep[index]),
        rows: visibleRows.map((row) => {
          const ownerNames = row.owners.map((o) => o.preferred_name).join(", ");
          const kindKey = LOYALTY_KIND_KEYS[row.kind];
          const kindLabel = kindKey ? t(kindKey) : row.kind;
          const expDisplay = row.next_expiration_on
            ? formatDate(row.next_expiration_on)
            : row.expiration_policy?.trim() || dash;
          return [
            row.name,
            ownerNames || dash,
            kindLabel,
            row.balance ? formatInteger(locale, row.balance) : dash,
            row.unit || dash,
            expDisplay,
            (row.notes ?? "").trim() || dash,
          ].filter((_, index) => keep[index]);
        }),
      };
    },
    [cols, dash, formatDate, locale, t, visibleRows],
  );

  return (
    <div className="spreadsheet-section" data-testid="loyalty-spreadsheet">
      <SpreadsheetToolbar
        query={query}
        onQueryChange={setQuery}
        rowCount={visibleRows.length}
        totalCount={rows.length - hiddenZeroCount}
        hideZeroActive={!showZeroBalances}
        hiddenZeroCount={hiddenZeroCount}
        onCopyTsv={buildTsv}
        maskAmounts={maskAmounts}
        testId="loyalty-sheet-toolbar"
      >
        {cols.button}
      </SpreadsheetToolbar>
      {cols.panel}
      <SpreadsheetScrollFrame>
        <table className="spreadsheet-table" data-spreadsheet-table="loyalty">
          <thead>
            <tr onContextMenu={cols.onHeaderContextMenu}>
              {cols.visibleIds.map((colId) => {
                switch (colId) {
                  case "program":
                    return <SortableHeader key={colId} column="program" label={t("sheet-col-program")} activeCol={sortCol} direction={sortDir} onSort={toggleSort} className="spreadsheet-col-sticky" />;
                  case "owner":
                    return <SortableHeader key={colId} column="owner" label={t("sheet-col-owner")} activeCol={sortCol} direction={sortDir} onSort={toggleSort} />;
                  case "kind":
                    return <SortableHeader key={colId} column="kind" label={t("sheet-col-kind")} activeCol={sortCol} direction={sortDir} onSort={toggleSort} />;
                  case "balance":
                    return <SortableHeader key={colId} column="balance" label={t("sheet-col-balance")} activeCol={sortCol} direction={sortDir} onSort={toggleSort} numeric />;
                  case "unit":
                    return <SortableHeader key={colId} column="unit" label={t("sheet-col-unit")} activeCol={sortCol} direction={sortDir} onSort={toggleSort} />;
                  case "expiration":
                    return <SortableHeader key={colId} column="expiration" label={t("sheet-col-expiration")} activeCol={sortCol} direction={sortDir} onSort={toggleSort} />;
                  case "notes":
                    return <SortableHeader key={colId} column="notes" label={t("sheet-col-notes")} activeCol={sortCol} direction={sortDir} onSort={toggleSort} />;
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
              visibleRows.map((row, idx) => {
                const primaryColor = row.owners[0]?.color ?? null;
                const accent = ownerAccentColor(row.is_joint, primaryColor);
                const ownerNames = row.owners.map((o) => o.preferred_name).join(", ");
                const kindKey = LOYALTY_KIND_KEYS[row.kind];
                const kindLabel = kindKey ? t(kindKey) : row.kind;
                const expDateText = row.next_expiration_on
                  ? formatDate(row.next_expiration_on)
                  : row.expiration_policy?.trim() || null;

                const buildMenuEntries = (): ContextMenuEntry[] => {
                  const entries: ContextMenuEntry[] = [];
                  if (onEditProgram) {
                    entries.push({
                      id: "edit",
                      requiresWrite: true,
                      label: t("ctx-edit"),
                      onSelect: () => onEditProgram(row),
                    });
                  }
                  entries.push({
                    id: "copy",
                    label: t("ctx-copy"),
                    onSelect: () => {
                      if (maskAmounts) {
                        void copyPlainText(row.name);
                        return;
                      }
                      const pts = row.balance
                        ? `${formatInteger(locale, row.balance)} ${row.unit}`
                        : dash;
                      void copyPlainText(`${row.name}: ${pts}`);
                    },
                  });
                  if (onDeleteProgram) {
                    entries.push({ id: "div-del", kind: "divider" });
                    entries.push({
                      id: "delete",
                      requiresWrite: true,
                      label: t("ctx-delete"),
                      danger: true,
                      onSelect: () => onDeleteProgram(row.id),
                    });
                  }
                  return entries;
                };

                return (
                  <tr
                    key={row.id}
                    className="spreadsheet-row row-owner-bar"
                    style={{ "--owner-accent": accent } as CSSProperties}
                    data-testid={`loy-sheet-row-${row.id}`}
                    data-search-record={`loyalty_program:${row.id}`}
                    onContextMenu={(e) => openContextMenu(e, buildMenuEntries())}
                  >
                    {cols.visibleIds.map((colId) => {
                      switch (colId) {
                        case "program":
                          return (
                            <td key={colId} className="spreadsheet-col-sticky spreadsheet-cell-name">
                              <LedgerWriteButton
                                type="button"
                                className="spreadsheet-link-btn"
                                data-sheet-row-edit="true"
                                title={t("ctx-edit")}
                                onClick={() => onEditProgram?.(row)}
                              >
                                <span className="spreadsheet-name-text">{row.name}</span>
                              </LedgerWriteButton>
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
                                <span>{ownerNames || dash}</span>
                              </span>
                            </td>
                          );
                        case "kind":
                          return (
                            <td key={colId} className="spreadsheet-cell-nowrap">{kindLabel}</td>
                          );
                        case "balance":
                          return (
                            <td key={colId} className="spreadsheet-td--editable spreadsheet-td--num">
                              <InlineIntegerCell
                                value={row.balance}
                                mode="points"
                                ariaLabel={`${row.name} ${t("sheet-col-balance")}`}
                                maskAmounts={maskAmounts}
                                enterAdvancesRow={enterAdvancesRow}
                                sheetCol="balance"
                                rowIndex={idx}
                                testId={`loy-sheet-balance-${row.id}`}
                                onSave={(nextVal) => saveBalance(row, nextVal)}
                              />
                            </td>
                          );
                        case "unit":
                          return (
                            <td key={colId} className="spreadsheet-cell-nowrap">{row.unit || dash}</td>
                          );
                        case "expiration":
                          return (
                            <td
                              key={colId}
                              className="spreadsheet-cell-truncate"
                              title={row.expiration_policy ?? undefined}
                            >
                              {expDateText || row.next_expiration_on ? (
                                <span className="spreadsheet-renewal-cell">
                                  {expDateText && (
                                    <span className={row.next_expiration_on ? "mono-num" : undefined}>
                                      {expDateText}
                                    </span>
                                  )}
                                  <LoyaltyExpiryCountdownPill
                                    expiresOn={row.next_expiration_on}
                                    today={today}
                                    compact
                                    testId={`loy-sheet-expiry-pill-${row.id}`}
                                  />
                                </span>
                              ) : (
                                <span className="spreadsheet-muted">{dash}</span>
                              )}
                            </td>
                          );
                        case "notes":
                          return (
                            <td key={colId} className="spreadsheet-td--editable">
                              <InlineNotesCell
                                value={row.notes}
                                ariaLabel={`${row.name} ${t("sheet-col-notes")}`}
                                enterAdvancesRow={enterAdvancesRow}
                                sheetCol="notes"
                                rowIndex={idx}
                                testId={`loy-sheet-notes-${row.id}`}
                                onSave={(nextNotes) => saveNotes(row, nextNotes)}
                              />
                            </td>
                          );
                        case "actions":
                          return (
                            <td key={colId} className="spreadsheet-td--actions">
                              <div className="spreadsheet-action-group">
                                <button
                                  type="button"
                                  className="spreadsheet-action-btn spreadsheet-action-btn--icon"
                                  aria-label={`${row.name} ${t("sheet-more-actions")}`}
                                  aria-haspopup="menu"
                                  title={t("sheet-more-actions")}
                                  data-testid={`loy-sheet-more-${row.id}`}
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
            <tfoot className="spreadsheet-tfoot" data-testid="loy-sheet-tfoot">
              <tr className="spreadsheet-totals-row" data-testid="loy-sheet-totals">
                {cols.visibleIds.map((colId, index) => {
                  // The label cell spans the visible columns before the first total.
                  if (index < totalsLabelSpan) {
                    return index === 0 ? (
                      <td key={colId} className="spreadsheet-col-sticky" colSpan={totalsLabelSpan}>
                        <strong>{t("sheet-total-rows", { count: visibleRows.length })}</strong>
                      </td>
                    ) : null;
                  }
                  switch (colId) {
                    case "balance":
                      return (
                        <td
                          key={colId}
                          className="spreadsheet-td--num mono-num"
                          data-testid="loy-sheet-total-points"
                        >
                          {totalPoints === null ? (
                            <span className="spreadsheet-muted">{dash}</span>
                          ) : (
                            <MaskedValue
                              value={formatInteger(locale, totalPoints)}
                              masked={maskAmounts}
                              className="mono-num"
                            />
                          )}
                        </td>
                      );
                    default:
                      return <td key={colId} />;
                  }
                })}
              </tr>
            </tfoot>
          )}
        </table>
      </SpreadsheetScrollFrame>
    </div>
  );
});
