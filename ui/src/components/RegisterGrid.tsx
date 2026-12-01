import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ClipboardEvent,
  type KeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type MutableRefObject,
} from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { useI18n } from "@/i18n/I18nProvider";
import { localizeFieldName } from "@/i18n/fieldLabels";
import { Last4CopyPill } from "./Last4CopyPill";
import { MaskedMoneyValue, MaskedPercentValue, MaskedValue, usePrivacyMask } from "./MaskedValue";
import {
  computeUtilizationDecimalString,
  defaultCurrencyScale,
  formatInvalidPasteForInput,
  formatRelativeAge,
  getCachedCollator,
  minorUnitsToEditableString,
  parseBalanceExpressionToMinor,
  parseStrictBigInt,
  trySanitizeMoneyInput,
} from "@/i18n/format";
import type { StaticMessageId } from "@/i18n/keys";
import {
  createIdempotencyKey,
  isStaleSessionError,
  normalizeIpcError,
  type CaiShenClient,
} from "@/ipc/client";
import type {
  AccountRowDto,
  AccountsViewDto,
  AttachmentMetaDto,
  CustomColumnDefDto,
  CustomColumnValueDto,
  FooterDto,
  PersonDto,
  RegisterFilterDto,
  RegisterLayoutDto,
  SaveBalanceResponseDto,
  UndoResponseDto,
  ViewMode,
} from "@/ipc/types";
import { DENSITY_ROW_HEIGHTS, type DensityMode } from "@/themes/themes";
import { ColumnLayoutPanel, type ColumnLayoutPreset } from "./ColumnLayoutPanel";
import { buildAccountContextMenuEntries, copyPlainText, useContextMenu } from "./ContextMenu";
import { EmptyState } from "./EmptyState";
import { FooterAndSnapshot } from "./FooterAndSnapshot";
import { HideZeroToggleChip } from "./HideZeroToggleChip";
import { isZeroMinorBalance, ownerAccentColor } from "./formHelpers";
import {
  CollapsibleHeaderSection,
  ScreenHeader,
  withScreenChrome,
} from "./ScreenHeader";
import { useGlobalPersonFilter, useReportGlobalPersonCounts } from "@/hooks/useGlobalPersonFilter";
import { PersonFilterBar } from "./PersonFilterBar";
import {
  REGISTER_KIND_GROUPS,
  classifyRegisterKindGroup,
  computeRegisterKindCounts,
  filterRegisterRowsByKindGroup,
  type RegisterKindGroup,
} from "./registerKinds";
import {
  StalenessBadge,
  localizeBucket,
  localizeKind,
  normalizeStaleness,
} from "./StalenessBadge";
import { StatusBanner } from "./StatusBanner";
import {
  ClosedBadge,
  StatusFilterBar,
  computeStatusCounts,
  filterNeedsClosedRows,
  isClosedOnDate,
  matchesStatusFilter,
  type AccountStatusFilter,
} from "./StatusFilterBar";
import { TabBar } from "./TabBar";
import { useToast } from "./ToastProvider";
import { serializeTableToTsv, sheetCellCopyText } from "./spreadsheet/SpreadsheetPrimitives";
import { ViewModeToggle } from "./spreadsheet/ViewModeToggle";
import { useScreenActions } from "./useScreenActions";

const SECRET_COLUMN_BLOCKLIST = new Set([
  "dob",
  "tax_id",
  "password",
  "secret",
  "secret_note",
]);

interface ColumnDef {
  readonly id: string;
  readonly labelKey?: StaticMessageId;
  readonly customLabel?: string;
  readonly defaultWidth: number;
  readonly frozen?: boolean;
  readonly numeric?: boolean;
  readonly sortField?: string;
  readonly customDef?: CustomColumnDefDto;
}

const CUSTOM_COL_PREFIX = "custom:";

function customColumnId(defId: number): string {
  return `${CUSTOM_COL_PREFIX}${defId}`;
}

function parseCustomColumnId(id: string): number | null {
  if (!id.startsWith(CUSTOM_COL_PREFIX)) {
    return null;
  }
  const num = Number(id.slice(CUSTOM_COL_PREFIX.length));
  return Number.isInteger(num) && num > 0 ? num : null;
}

function balanceDraftKey(rowId: number): string {
  return `balance:${rowId}`;
}

function customDraftKey(defId: number, rowId: number): string {
  return `custom:${defId}:${rowId}`;
}

function cellElementId(rowId: number, colId: string): string {
  return `register-cell-${rowId}-${colId.replace(/[^A-Za-z0-9_-]/g, "_")}`;
}

const DESC_FIRST_SORT_FIELDS = new Set<string>(["balance", "utilization"]);

const ALL_COLUMNS: readonly ColumnDef[] = [
  { id: "name", labelKey: "col-name", defaultWidth: 265, frozen: true, sortField: "name" },
  { id: "owners", labelKey: "col-owners", defaultWidth: 165 },
  { id: "balance", labelKey: "col-balance", defaultWidth: 145, numeric: true, sortField: "balance" },
  { id: "staleness", labelKey: "col-staleness", defaultWidth: 120, sortField: "staleness" },
  { id: "last_checked", labelKey: "col-last-checked", defaultWidth: 130, sortField: "last_checked" },
  { id: "kind", labelKey: "col-kind", defaultWidth: 130, sortField: "kind" },
  { id: "bucket", labelKey: "col-bucket", defaultWidth: 120, sortField: "bucket" },
  { id: "credit_limit", labelKey: "col-credit-limit", defaultWidth: 130, numeric: true, sortField: "credit_limit" },
  { id: "utilization", labelKey: "col-utilization", defaultWidth: 110, numeric: true, sortField: "utilization" },
  { id: "pending_amount", labelKey: "col-pending", defaultWidth: 120, numeric: true, sortField: "pending_amount" },
  { id: "annual_fee", labelKey: "col-annual-fee", defaultWidth: 115, numeric: true, sortField: "annual_fee" },
  { id: "due_day", labelKey: "col-due-day", defaultWidth: 90, numeric: true, sortField: "due_day" },
  { id: "statement_close_day", labelKey: "col-close-day", defaultWidth: 95, numeric: true, sortField: "statement_close_day" },
  { id: "last4", labelKey: "col-last4", defaultWidth: 90, sortField: "last4" },
  { id: "login", labelKey: "col-login", defaultWidth: 165 },
  { id: "notes", labelKey: "col-notes", defaultWidth: 220, sortField: "notes" },
] as const;

const COMPACT_PRESET_COLUMNS = new Set(["name", "owners", "balance", "staleness", "kind"]);

const RECONCILIATION_PRESET_COLUMNS = new Set([
  "name",
  "owners",
  "balance",
  "staleness",
  "last_checked",
  "last4",
  "notes",
  "credit_limit",
]);

export type RegisterTabId = RegisterKindGroup;

const ALL_ACCOUNTS_DEFAULT_COLUMNS = new Set([
  "name", "owners", "balance", "staleness", "last_checked", "kind", "notes",
]);

function buildAllColumns(customDefs: readonly CustomColumnDefDto[], collator: Intl.Collator): ColumnDef[] {
  const customCols: ColumnDef[] = [...customDefs]
    .sort((a, b) => a.sort_order - b.sort_order || collator.compare(a.name, b.name) || a.id - b.id)
    .map((def) => {
      const colId = customColumnId(def.id);
      return {
        id: colId,
        customLabel: def.name,
        defaultWidth: 145,
        numeric: def.col_type === "money",
        sortField: colId,
        customDef: def,
      };
    });
  return [...ALL_COLUMNS, ...customCols];
}

function defaultLayout(
  columns: readonly ColumnDef[],
  tab: RegisterTabId,
): RegisterLayoutDto {
  return {
    order: columns.map((c) => c.id),
    hidden: tab === "all"
      ? columns.filter((col) => !ALL_ACCOUNTS_DEFAULT_COLUMNS.has(col.id)).map((col) => col.id)
      : [],
    widths: Object.fromEntries(columns.map((c) => [c.id, c.defaultWidth])),
  };
}

function normalizeLayout(
  columns: readonly ColumnDef[],
  tab: RegisterTabId,
  saved?: RegisterLayoutDto | null,
): RegisterLayoutDto {
  const colById = new Map(columns.map((c) => [c.id, c]));
  const base = defaultLayout(columns, tab);
  if (!saved) {
    return base;
  }
  const seen = new Set<string>(["name"]);
  const order: string[] = ["name"];
  for (const id of saved.order ?? []) {
    if (colById.has(id) && !seen.has(id)) {
      seen.add(id);
      order.push(id);
    }
  }
  for (const col of columns) {
    if (!seen.has(col.id)) {
      seen.add(col.id);
      order.push(col.id);
    }
  }
  const hidden = (saved.hidden ?? []).filter((id) => id !== "name" && colById.has(id));
  const widths: Record<string, number> = { ...base.widths };
  for (const [k, v] of Object.entries(saved.widths ?? {})) {
    if (colById.has(k) && typeof v === "number" && Number.isFinite(v) && v >= 70 && v <= 600) {
      widths[k] = Math.round(v);
    }
  }
  return { order, hidden, widths };
}

function compareByCustomDef(
  a: AccountRowDto,
  b: AccountRowDto,
  def: CustomColumnDefDto,
  valueMap: Map<string, string>,
  desc: boolean,
  collator: Intl.Collator,
): number {
  const factor = desc ? -1 : 1;
  const aRaw = valueMap.get(`${def.id}:${a.id}`) ?? null;
  const bRaw = valueMap.get(`${def.id}:${b.id}`) ?? null;
  let cmp = 0;

  if (aRaw === null && bRaw === null) {
    cmp = 0;
  } else if (aRaw === null) {
    cmp = 1;
  } else if (bRaw === null) {
    cmp = -1;
  } else if (def.col_type === "money") {
    const aBig = parseStrictBigInt(aRaw);
    const bBig = parseStrictBigInt(bRaw);
    if (aBig !== null && bBig !== null) {
      cmp = aBig < bBig ? -1 : aBig > bBig ? 1 : 0;
    } else {
      cmp = collator.compare(aRaw, bRaw);
    }
  } else if (def.col_type === "boolean") {
    const aNum = aRaw === "true" ? 1 : 0;
    const bNum = bRaw === "true" ? 1 : 0;
    cmp = aNum - bNum;
  } else {
    cmp = collator.compare(aRaw, bRaw);
  }

  if (cmp !== 0) {
    return cmp * factor;
  }
  return collator.compare(a.name, b.name);
}

const STALENESS_SORT_RANK: Record<string, number> = {
  unknown: 0,
  stale: 1,
  aging: 2,
  fresh: 3,
};

function compareNullableBigInt(a: bigint | null, b: bigint | null): number {
  if (a === null && b === null) return 0;
  if (a === null) return -1;
  if (b === null) return 1;
  return a < b ? -1 : a > b ? 1 : 0;
}

function compareNullableNumber(
  a: number | null | undefined,
  b: number | null | undefined,
): number {
  const aVal = a !== null && a !== undefined && Number.isFinite(a) ? a : null;
  const bVal = b !== null && b !== undefined && Number.isFinite(b) ? b : null;
  if (aVal === null && bVal === null) return 0;
  if (aVal === null) return -1;
  if (bVal === null) return 1;
  return aVal < bVal ? -1 : aVal > bVal ? 1 : 0;
}

function hasExactUtilization(balance: bigint | null, limit: bigint | null): boolean {
  return balance !== null && limit !== null && limit > 0n;
}

function compareRowUtilization(a: AccountRowDto, b: AccountRowDto): number {
  const aBal = a.balance_minor != null ? parseStrictBigInt(a.balance_minor) : null;
  const aLim = a.credit_limit_minor != null ? parseStrictBigInt(a.credit_limit_minor) : null;
  const bBal = b.balance_minor != null ? parseStrictBigInt(b.balance_minor) : null;
  const bLim = b.credit_limit_minor != null ? parseStrictBigInt(b.credit_limit_minor) : null;
  const aExact = hasExactUtilization(aBal, aLim);
  const bExact = hasExactUtilization(bBal, bLim);
  if (aExact && bExact && aBal !== null && aLim !== null && bBal !== null && bLim !== null) {
    // Exact cross-multiplication. Never narrows to JS Number.
    const lhs = aBal * bLim;
    const rhs = bBal * aLim;
    return lhs < rhs ? -1 : lhs > rhs ? 1 : 0;
  }
  // Match compareNullableBigInt: a missing ratio is less than a known ratio.
  if (aExact === bExact) {
    return 0;
  }
  return aExact ? 1 : -1;
}

export function compareByField(
  a: AccountRowDto,
  b: AccountRowDto,
  field: string,
  desc: boolean,
  collator: Intl.Collator,
): number {
  const factor = desc ? -1 : 1;
  let cmp = 0;

  switch (field) {
    case "name":
      cmp = collator.compare(a.name, b.name);
      break;
    case "kind":
      cmp = collator.compare(a.kind, b.kind);
      break;
    case "subtype":
      cmp = collator.compare(a.subtype ?? "", b.subtype ?? "");
      break;
    case "currency":
      cmp = collator.compare(a.currency, b.currency);
      break;
    case "bucket":
      cmp = collator.compare(a.bucket, b.bucket);
      break;
    case "balance": {
      const aBal =
        a.converted_balance_minor != null ? parseStrictBigInt(a.converted_balance_minor) : null;
      const bBal =
        b.converted_balance_minor != null ? parseStrictBigInt(b.converted_balance_minor) : null;
      cmp = compareNullableBigInt(aBal, bBal);
      break;
    }
    case "utilization":
      cmp = compareRowUtilization(a, b);
      break;
    case "staleness":
      cmp = (STALENESS_SORT_RANK[a.staleness] ?? 0) - (STALENESS_SORT_RANK[b.staleness] ?? 0);
      break;
    case "opened_on": {
      const av = a.opened_on ?? "";
      const bv = b.opened_on ?? "";
      cmp = av < bv ? -1 : av > bv ? 1 : 0;
      break;
    }
    case "closed_on": {
      const av = a.closed_on ?? "";
      const bv = b.closed_on ?? "";
      cmp = av < bv ? -1 : av > bv ? 1 : 0;
      break;
    }
    case "last_checked": {
      const av = a.last_checked ?? "";
      const bv = b.last_checked ?? "";
      cmp = av < bv ? -1 : av > bv ? 1 : 0;
      break;
    }
    case "last4": {
      const av = a.last4 ?? "";
      const bv = b.last4 ?? "";
      cmp = av < bv ? -1 : av > bv ? 1 : 0;
      break;
    }
    case "notes":
      cmp = collator.compare(a.notes ?? "", b.notes ?? "");
      break;
    case "due_day":
      cmp = compareNullableNumber(a.due_day, b.due_day);
      break;
    case "statement_close_day":
      cmp = compareNullableNumber(a.statement_close_day, b.statement_close_day);
      break;
    case "credit_limit":
    case "pending_amount":
    case "annual_fee": {
      const aStr =
        field === "credit_limit"
          ? a.credit_limit_minor
          : field === "pending_amount"
            ? a.pending_amount_minor
            : a.annual_fee_minor;
      const bStr =
        field === "credit_limit"
          ? b.credit_limit_minor
          : field === "pending_amount"
            ? b.pending_amount_minor
            : b.annual_fee_minor;
      const aBig = aStr != null ? parseStrictBigInt(aStr) : null;
      const bBig = bStr != null ? parseStrictBigInt(bStr) : null;
      cmp = compareNullableBigInt(aBig, bBig);
      break;
    }
    default:
      cmp = 0;
  }

  if (cmp !== 0) {
    return cmp * factor;
  }
  // SPEC.md section 6: single-column sort always breaks ties by name.
  return collator.compare(a.name, b.name);
}

/**
 * Recomputes visible footer totals after client-side filtering while keeping
 * unfiltered household totals intact.
 */
export function computeFilteredFooter(
  rows: readonly AccountRowDto[],
  baseFooter: FooterDto,
  personId: number | null | undefined,
  reportingCurrency: string,
  today?: string | null,
): FooterDto {
  let visibleTotal = 0n;
  let visibleExcluded = 0;
  let cardLimit = 0n;
  let pendingTotal = 0n;
  let annualFeeTotal = 0n;
  let openCardBalanceTotal = 0n;
  let sawOpenCardBalance = false;
  let personShareTotal = 0n;
  const reportingUpper = reportingCurrency.trim().toUpperCase();

  for (const row of rows) {
    const isClosed = Boolean(row.closed_on && (!today || row.closed_on <= today));
    const isDebt = row.kind === "credit_card" || row.kind === "loan";

    if (row.kind === "credit_card" && !isClosed) {
      // Without client-side FX rates for native credit_limit/pending/annual_fee, only
      // sum reporting-currency cards so aggregate utilization numerator & denominator match.
      if (row.currency.trim().toUpperCase() === reportingUpper) {
        const limitVal =
          row.credit_limit_minor != null ? parseStrictBigInt(row.credit_limit_minor) : null;
        if (limitVal !== null && limitVal > 0n) {
          cardLimit += limitVal;
        }
        const pendingVal =
          row.pending_amount_minor != null ? parseStrictBigInt(row.pending_amount_minor) : null;
        if (pendingVal !== null) {
          pendingTotal += pendingVal;
        }
        const feeVal =
          row.annual_fee_minor != null ? parseStrictBigInt(row.annual_fee_minor) : null;
        if (feeVal !== null) {
          annualFeeTotal += feeVal;
        }
        const convertedBal =
          row.converted_balance_minor != null
            ? parseStrictBigInt(row.converted_balance_minor)
            : null;
        if (convertedBal !== null && limitVal !== null && limitVal > 0n) {
          openCardBalanceTotal += convertedBal;
          sawOpenCardBalance = true;
        }
      }
    }

    // Matches Rust FooterAccumulator: closed non-debt accounts and closed debt with
    // zero native balance leave totals before missing-quote exclusion checks.
    const nativeBalance =
      row.balance_minor != null ? parseStrictBigInt(row.balance_minor) : null;
    const closedLeavesTotals = isClosed && (!isDebt || nativeBalance === 0n);
    if (closedLeavesTotals) {
      continue;
    }

    if (nativeBalance === null || row.converted_balance_minor == null) {
      visibleExcluded += 1;
      continue;
    }

    const amt = parseStrictBigInt(row.converted_balance_minor);
    if (amt === null) {
      visibleExcluded += 1;
      continue;
    }

    // Matches Book::footer(): sum reporting-currency converted_balance_minor directly
    // without negating liabilities.
    visibleTotal += amt;

    if (personId != null && row.owner_ids.includes(personId)) {
      const ownerCount = BigInt(Math.max(1, row.owner_ids.length));
      const base = amt / ownerCount;
      const leftover = amt - base * ownerCount;
      personShareTotal += row.owner_ids[0] === personId ? base + leftover : base;
    }
  }

  return {
    visible_total_minor: visibleTotal.toString(),
    person_share_minor: personId != null ? personShareTotal.toString() : null,
    household_total_minor: baseFooter.household_total_minor,
    visible_excluded_count: visibleExcluded,
    household_excluded_count: baseFooter.household_excluded_count,
    credit_limit_total_minor: cardLimit.toString(),
    pending_total_minor: pendingTotal.toString(),
    annual_fee_total_minor: annualFeeTotal.toString(),
    open_card_balance_total_minor: sawOpenCardBalance ? openCardBalanceTotal.toString() : null,
  };
}

interface InvalidDraftEntry {
  value: string;
  baseVersion: number;
  baseRow?: AccountRowDto;
}

interface EditingState {
  rowId: number;
  value: string;
  baseVersion: number;
  baseRow: AccountRowDto;
  invalid: boolean;
  /** True when opened under strict no_peek mode with an empty replacement draft. */
  maskedBlank?: boolean;
}

interface CustomEditingState {
  rowId: number;
  defId: number;
  value: string;
  baseVersion: number;
  invalid: boolean;
  maskedBlank?: boolean;
}

interface RegisterGridRowProps {
  client?: CaiShenClient;
  row: AccountRowDto;
  rowIndex: number;
  translateY: number;
  totalWidth: number;
  rowHeight: number;
  visibleColumns: readonly ColumnDef[];
  columnWidths: Record<string, number>;
  isActiveRow: boolean;
  activeColIndex: number;
  rowEditing: EditingState | null;
  rowCustomEditing: CustomEditingState | null;
  balanceInvalidDraft: InvalidDraftEntry | undefined;
  rowCustomInvalidDrafts: ReadonlyMap<number, InvalidDraftEntry> | undefined;
  rowCustomValues: ReadonlyMap<number, string> | undefined;
  attachmentCount: number;
  reportingCurrency: string;
  reportingScale: number;
  today?: string;
  maskAmounts?: boolean;
  lockEpoch?: number;
  readOnly: boolean;
  onCellClick: (row: AccountRowDto, rowIndex: number, colIndex: number) => void;
  onCellDoubleClick: (row: AccountRowDto, col: ColumnDef) => void;
  onSelectRow: (row: AccountRowDto) => void;
  onOpenAttachments?: (row: AccountRowDto) => void;
  onOpenLogin: (url: string) => void;
  onRowContextMenu?: (e: ReactMouseEvent, row: AccountRowDto) => void;
  onOpenRowMenu?: (anchor: HTMLElement, row: AccountRowDto) => void;
  onBalanceEditorChange: (value: string) => void;
  onBalanceEditorPaste: (e: ClipboardEvent<HTMLInputElement>) => void;
  onBalanceEditorBlur: (row: AccountRowDto) => void;
  onBalanceEditorKeyDown: (
    e: KeyboardEvent<HTMLInputElement>,
    row: AccountRowDto,
    rowIndex: number,
    colIndex: number,
  ) => void;
  onCustomBoolChange: (row: AccountRowDto, def: CustomColumnDefDto, value: string) => void;
  onCustomEditorChange: (value: string) => void;
  onCustomEditorPaste: (
    e: ClipboardEvent<HTMLInputElement>,
    row: AccountRowDto,
    def: CustomColumnDefDto,
  ) => void;
  onCustomEditorBlur: (row: AccountRowDto, def: CustomColumnDefDto) => void;
  onCustomEditorKeyDown: (
    e: KeyboardEvent<HTMLInputElement>,
    row: AccountRowDto,
    def: CustomColumnDefDto,
    rowIndex: number,
    colIndex: number,
  ) => void;
  onStartCustomEdit: (row: AccountRowDto, def: CustomColumnDefDto) => void;
  editorInputRef: MutableRefObject<HTMLInputElement | null>;
  customEditorRef: MutableRefObject<HTMLInputElement | null>;
  onRowRender?: (rowId: number) => void;
}

export const RegisterGridRow = memo(function RegisterGridRow({
  client,
  row,
  rowIndex,
  translateY,
  totalWidth,
  rowHeight,
  visibleColumns,
  columnWidths,
  isActiveRow,
  activeColIndex,
  rowEditing,
  rowCustomEditing,
  balanceInvalidDraft,
  rowCustomInvalidDrafts,
  rowCustomValues,
  attachmentCount,
  reportingCurrency,
  reportingScale,
  today,
  maskAmounts = false,
  lockEpoch = 0,
  readOnly,
  onCellClick,
  onCellDoubleClick,
  onSelectRow,
  onOpenAttachments,
  onOpenLogin,
  onRowContextMenu,
  onOpenRowMenu,
  onBalanceEditorChange,
  onBalanceEditorPaste,
  onBalanceEditorBlur,
  onBalanceEditorKeyDown,
  onCustomBoolChange,
  onCustomEditorChange,
  onCustomEditorPaste,
  onCustomEditorBlur,
  onCustomEditorKeyDown,
  onStartCustomEdit,
  editorInputRef,
  customEditorRef,
  onRowRender,
}: RegisterGridRowProps) {
  onRowRender?.(row.id);

  const { t, formatInt, formatMoney, formatDate, formatPercent } = useI18n();
  const scale = row.currency_scale ?? defaultCurrencyScale(row.currency);
  const ownerAccent = ownerAccentColor(row.is_joint, row.primary_owner_color);
  const rowStyle = {
    transform: `translateY(${translateY}px)`,
    width: `${totalWidth}px`,
    height: `${rowHeight}px`,
    "--row-owner-accent": ownerAccent,
  } as CSSProperties;

  const utilization =
    row.utilization ??
    computeUtilizationDecimalString(row.balance_minor, row.credit_limit_minor, 3);

  return (
    <div
      role="row"
      aria-rowindex={rowIndex + 2}
      className={`grid-row ${isActiveRow ? "grid-row--active" : ""}`}
      style={rowStyle}
      data-row-id={row.id}
      data-joint={row.is_joint ? "true" : "false"}
      onContextMenu={(e) => onRowContextMenu?.(e, row)}
    >
      {visibleColumns.map((col, colIndex) => {
        const width = columnWidths[col.id] ?? col.defaultWidth;
        const isSelected = isActiveRow && activeColIndex === colIndex;
        const isEditingBalance = col.id === "balance" && rowEditing !== null;
        const customInvalidDraft = col.customDef
          ? rowCustomInvalidDrafts?.get(col.customDef.id)
          : undefined;
        const customValue = col.customDef ? rowCustomValues?.get(col.customDef.id) : undefined;
        const copyValue = col.id === "name"
          ? row.name
          : !customInvalidDraft && (col.customDef?.col_type === "date" || col.customDef?.col_type === "url")
            ? customValue ?? undefined
            : undefined;
        const cellHasInvalidDraft = Boolean(
          (col.id === "balance" && balanceInvalidDraft) || customInvalidDraft,
        );

        return (
          <div
            key={col.id}
            id={cellElementId(row.id, col.id)}
            role="gridcell"
            aria-colindex={colIndex + 1}
            aria-selected={isSelected}
            aria-invalid={cellHasInvalidDraft || undefined}
            data-invalid-draft={cellHasInvalidDraft ? "true" : undefined}
            className={[
              "grid-cell",
              col.frozen ? "grid-cell--frozen" : "",
              col.numeric ? "grid-cell--numeric" : "",
              isSelected ? "grid-cell--selected" : "",
              cellHasInvalidDraft ? "grid-cell--invalid" : "",
            ]
              .filter(Boolean)
              .join(" ")}
            style={{ width: `${width}px` }}
            title={col.id === "last_checked" && row.last_checked
              ? formatRelativeAge(row.last_checked, today, t) ?? undefined
              : undefined}
            onClick={(e) => {
              if (e.target instanceof Element && !e.target.closest("button, input, select, a")) {
                onCellClick(row, rowIndex, colIndex);
              }
            }}
            data-copy-value={copyValue}
            onDoubleClick={(e) => {
              if (e.target instanceof Element && !e.target.closest("button, input, select, textarea, a")) {
                onCellDoubleClick(row, col);
              }
            }}
          >
            {col.id === "name" && (
              <>
                {!row.is_joint && row.primary_owner_color && (
                  <span
                    className="owner-dot"
                    style={{ background: row.primary_owner_color }}
                    aria-hidden="true"
                  />
                )}
                <button
                  type="button"
                  className="register-row-name"
                  title={row.name}
                  onClick={(e) => {
                    e.stopPropagation();
                    onSelectRow(row);
                  }}
                  onDoubleClick={(e) => e.stopPropagation()}
                >
                  {row.name}
                </button>
                {row.is_joint && (
                  <span className="tag-badge tag-badge--joint">{t("badge-joint")}</span>
                )}
                {row.closed_on && (
                  <ClosedBadge
                    closedOn={row.closed_on}
                    compact={true}
                    testId={`row-closed-badge-${row.id}`}
                  />
                )}
                <div className="register-row-actions">
                  {onOpenAttachments && attachmentCount > 0 && (
                    <button
                      type="button"
                      className="spreadsheet-action-btn register-row-attachment-badge mono-num"
                      data-testid={`row-attachments-btn-${row.id}`}
                      aria-label={t("att-open-button-count", { count: attachmentCount })}
                      title={t("att-open-button-count", { count: attachmentCount })}
                      onDoubleClick={(e) => e.stopPropagation()}
                      onClick={(e) => {
                        e.stopPropagation();
                        onOpenAttachments(row);
                      }}
                    >
                      {formatInt(attachmentCount)}
                    </button>
                  )}
                  {onOpenRowMenu && (
                    <button
                      type="button"
                      className="spreadsheet-action-btn spreadsheet-action-btn--icon register-row-more-btn"
                      data-testid={`register-row-more-${row.id}`}
                      title={t("sheet-more-actions")}
                      aria-label={`${row.name} ${t("sheet-more-actions")}`}
                      aria-haspopup="menu"
                      onDoubleClick={(e) => e.stopPropagation()}
                      onClick={(e) => {
                        e.stopPropagation();
                        onOpenRowMenu(e.currentTarget, row);
                      }}
                    >
                      ⋯
                    </button>
                  )}
                </div>
              </>
            )}

            {col.id === "owners" && (
              <span title={row.owner_names.join(", ")}>{row.owner_names.join(", ")}</span>
            )}

            {col.id === "balance" &&
              (isEditingBalance ? (
                <input
                  ref={editorInputRef}
                  type="text"
                  className="grid-cell-editor"
                  aria-label={`${row.name} ${t("col-balance")}`}
                  aria-invalid={rowEditing.invalid}
                  placeholder={rowEditing.maskedBlank ? "••••" : undefined}
                  title={t("balance-expression-hint")}
                  data-testid={`balance-editor-${row.id}`}
                  value={rowEditing.value}
                  onChange={(e) => onBalanceEditorChange(e.target.value)}
                  onPaste={onBalanceEditorPaste}
                  onBlur={() => onBalanceEditorBlur(row)}
                  onKeyDown={(e) => onBalanceEditorKeyDown(e, row, rowIndex, colIndex)}
                />
              ) : balanceInvalidDraft ? (
                <span
                  className="grid-cell-invalid-draft"
                  data-testid={`balance-cell-${row.id}`}
                  data-invalid-draft="true"
                >
                  {balanceInvalidDraft.value}
                </span>
              ) : (
                <MaskedMoneyValue
                  valueMinor={row.balance_minor}
                  currency={row.currency}
                  scale={scale}
                  maskAmounts={maskAmounts}
                  testId={`balance-cell-${row.id}`}
                />
              ))}

            {col.id === "staleness" && <StalenessBadge staleness={row.staleness} />}

            {col.id === "last_checked" && (
              <span className="mono-num">
                {row.last_checked ? formatDate(row.last_checked) : t("sheet-never")}
              </span>
            )}

            {col.id === "kind" && <span>{localizeKind(row.kind, t)}</span>}

            {col.id === "bucket" && <span>{localizeBucket(row.bucket, t)}</span>}

            {col.id === "credit_limit" && (
              <MaskedMoneyValue
                valueMinor={row.credit_limit_minor}
                currency={row.currency}
                scale={scale}
                maskAmounts={maskAmounts}
              />
            )}

            {col.id === "utilization" && (
              <MaskedPercentValue
                value={formatPercent(utilization)}
                maskAmounts={maskAmounts && utilization !== null}
              />
            )}

            {col.id === "pending_amount" && (
              <MaskedMoneyValue
                valueMinor={row.pending_amount_minor}
                currency={row.currency}
                scale={scale}
                maskAmounts={maskAmounts}
              />
            )}

            {col.id === "annual_fee" && (
              <MaskedMoneyValue
                valueMinor={row.annual_fee_minor}
                currency={row.currency}
                scale={scale}
                maskAmounts={maskAmounts}
              />
            )}

            {col.id === "due_day" && <span>{row.due_day ?? t("balance-unknown-dash")}</span>}

            {col.id === "statement_close_day" && (
              <span>{row.statement_close_day ?? t("balance-unknown-dash")}</span>
            )}

            {col.id === "last4" &&
              (row.last4?.trim() || row.account_number?.trim() ? (
                <Last4CopyPill
                  last4={row.last4}
                  fullNumber={row.account_number}
                  cardAccountId={row.kind === "credit_card" || row.kind === "debit_card" ? row.id : undefined}
                  client={client}
                  privacyMode={maskAmounts}
                  accountName={row.name}
                  lockEpoch={lockEpoch}
                  compact
                  testId={`register-last4-pill-${row.id}`}
                />
              ) : (
                <span className="mono-num">{t("balance-unknown-dash")}</span>
              ))}

            {col.id === "login" &&
              (row.login_url ? (
                <button
                  type="button"
                  className="btn-sm btn-subtle"
                  onClick={(e) => {
                    e.stopPropagation();
                    onOpenLogin(row.login_url!);
                  }}
                >
                  {row.login_username || t("register-open-login")}
                </button>
              ) : (
                <span>{row.login_username ?? t("balance-unknown-dash")}</span>
              ))}

            {col.id === "notes" && <span title={row.notes ?? ""}>{row.notes ?? ""}</span>}

            {col.customDef &&
              (() => {
                const def = col.customDef;
                const rawVal = customValue ?? null;
                const isEditingCustom =
                  rowCustomEditing !== null && rowCustomEditing.defId === def.id;

                if (def.col_type === "boolean") {
                  return (
                    <select
                      aria-label={`${row.name} ${def.name}`}
                      data-testid={`custom-cell-bool-${def.id}-${row.id}`}
                      disabled={readOnly}
                      value={rawVal ?? ""}
                      onClick={(e) => e.stopPropagation()}
                      onChange={(e) => onCustomBoolChange(row, def, e.target.value)}
                    >
                      <option value="">{t("ccol-bool-unset")}</option>
                      <option value="true">{t("ccol-bool-true")}</option>
                      <option value="false">{t("ccol-bool-false")}</option>
                    </select>
                  );
                }

                if (isEditingCustom) {
                  return (
                    <input
                      ref={customEditorRef}
                      type="text"
                      className="grid-cell-editor"
                      aria-label={`${row.name} ${def.name}`}
                      aria-invalid={rowCustomEditing.invalid}
                      data-testid={`custom-cell-editor-${def.id}-${row.id}`}
                      placeholder={
                        rowCustomEditing.maskedBlank
                          ? "••••"
                          : def.col_type === "date"
                            ? "YYYY-MM-DD"
                            : undefined
                      }
                      value={rowCustomEditing.value}
                      onChange={(e) => onCustomEditorChange(e.target.value)}
                      onPaste={(e) => onCustomEditorPaste(e, row, def)}
                      onBlur={() => onCustomEditorBlur(row, def)}
                      onKeyDown={(e) =>
                        onCustomEditorKeyDown(e, row, def, rowIndex, colIndex)
                      }
                    />
                  );
                }

                if (customInvalidDraft) {
                  return (
                    <span
                      className="grid-cell-invalid-draft"
                      data-testid={`custom-cell-${def.id}-${row.id}`}
                      data-invalid-draft="true"
                    >
                      {customInvalidDraft.value}
                    </span>
                  );
                }

                if (def.col_type === "money") {
                  const populated = rawVal != null && rawVal.trim() !== "";
                  return (
                    <MaskedValue
                      value={populated ? formatMoney(rawVal, reportingCurrency, reportingScale) : ""}
                      masked={populated && maskAmounts}
                      className="mono-num"
                      testId={`custom-cell-${def.id}-${row.id}`}
                    />
                  );
                }

                if (def.col_type === "url" && rawVal) {
                  return (
                    <div
                      style={{
                        display: "inline-flex",
                        alignItems: "center",
                        gap: "4px",
                        maxWidth: "100%",
                      }}
                      data-testid={`custom-cell-${def.id}-${row.id}`}
                    >
                      <button
                        type="button"
                        className="btn-sm btn-subtle"
                        onClick={(e) => {
                          e.stopPropagation();
                          onOpenLogin(rawVal);
                        }}
                      >
                        {t("ccol-open-url")}
                      </button>
                      <button
                        type="button"
                        className="btn-sm btn-subtle"
                        onClick={(e) => {
                          e.stopPropagation();
                          onStartCustomEdit(row, def);
                        }}
                      >
                        {t("ccol-edit-cell")}
                      </button>
                    </div>
                  );
                }

                const displayVal =
                  rawVal == null
                    ? t("balance-unknown-dash")
                    : def.col_type === "date"
                      ? formatDate(rawVal)
                      : rawVal;

                return (
                  <span
                    className={def.col_type === "date" ? "mono-num" : undefined}
                    data-testid={`custom-cell-${def.id}-${row.id}`}
                  >
                    {displayVal}
                  </span>
                );
              })()}
          </div>
        );
      })}
    </div>
  );
});

export interface RegisterGridProps {
  ignoredPeople?: ReadonlySet<number>;
  client: CaiShenClient;
  registerTab: RegisterTabId;
  onRegisterTabChange: (tab: RegisterTabId) => void;
  view: AccountsViewDto;
  people: PersonDto[];
  filter: RegisterFilterDto;
  onFilterChange: (next: RegisterFilterDto) => void;
  statusFilter?: AccountStatusFilter;
  onStatusFilterChange?: (next: AccountStatusFilter) => void;
  today: string;
  reportingCurrency: string;
  reportingScale: number;
  density: DensityMode;
  viewMode?: ViewMode;
  onChangeViewMode?: (next: ViewMode) => void;
  maskAmounts?: boolean;
  enterAdvancesRow?: boolean;
  showZeroBalances?: boolean;
  onToggleShowZeroBalances?: (nextShowZero: boolean) => void;
  savedLayout?: RegisterLayoutDto | null;
  onSaveLayout: (registerKey: string, layout: RegisterLayoutDto) => void;
  onDataUpdated: () => Promise<void>;
  onBalanceSaved?: (res: SaveBalanceResponseDto) => void;
  onUndoApplied?: (res: UndoResponseDto) => void;
  onCustomValueSaved?: (
    defId: number,
    recordId: number,
    saved: CustomColumnValueDto | null,
    nextRowVersion: number,
  ) => void;
  undoCount?: number;
  undoTopLabel?: string | null;
  onLockedError: () => void;
  onSelectRow: (row: AccountRowDto) => void;
  highlightedRowId?: number | null;
  customColumnDefs?: CustomColumnDefDto[];
  customColumnValues?: CustomColumnValueDto[];
  attachmentsMeta?: AttachmentMetaDto[];
  readOnly?: boolean;
  lockEpoch?: number;
  manualRefreshVersion?: number;
  footerCollapsed?: boolean;
  onFooterCollapsedChange?: (next: boolean) => void;
  onOpenCustomColumns?: () => void;
  onOpenAttachments?: (row: AccountRowDto) => void;
  onOpenNeedsReview?: () => void;
  onAddAccount?: () => void;
  onRowRender?: (rowId: number) => void;
}

const EMPTY_CUSTOM_DEFS: CustomColumnDefDto[] = [];
const EMPTY_CUSTOM_VALUES: CustomColumnValueDto[] = [];
const EMPTY_ATTACHMENTS_META: AttachmentMetaDto[] = [];

export const RegisterGrid = withScreenChrome(function RegisterGrid({
  ignoredPeople,
  client,
  registerTab,
  onRegisterTabChange,
  view,
  people,
  filter,
  onFilterChange,
  statusFilter,
  onStatusFilterChange,
  today,
  reportingCurrency,
  reportingScale,
  density,
  viewMode = "boxes",
  onChangeViewMode,
  maskAmounts = false,
  enterAdvancesRow = true,
  showZeroBalances = true,
  onToggleShowZeroBalances,
  savedLayout,
  onSaveLayout,
  onDataUpdated,
  onBalanceSaved,
  onUndoApplied,
  onCustomValueSaved,
  undoCount,
  undoTopLabel,
  onLockedError,
  onSelectRow,
  highlightedRowId,
  customColumnDefs = EMPTY_CUSTOM_DEFS,
  customColumnValues = EMPTY_CUSTOM_VALUES,
  attachmentsMeta = EMPTY_ATTACHMENTS_META,
  readOnly = false,
  lockEpoch = 0,
  manualRefreshVersion,
  footerCollapsed,
  onFooterCollapsedChange,
  onOpenCustomColumns,
  onOpenAttachments,
  onOpenNeedsReview,
  onAddAccount,
  onRowRender,
}: RegisterGridProps) {
  const { locale, t, formatMoney, formatDate, formatPercent } = useI18n();
  const { openContextMenu, openMenuAtElement } = useContextMenu();
  const { pushToast, getToastEpoch } = useToast();
  const { allowPeek } = usePrivacyMask();
  const strictNoPeek = maskAmounts && !allowPeek;
  const gridRef = useRef<HTMLDivElement | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const headerRef = useRef<HTMLDivElement | null>(null);
  const toolsRef = useRef<HTMLDivElement | null>(null);
  const toolsButtonRef = useRef<HTMLButtonElement | null>(null);
  const toolsId = useId();
  const [showTools, setShowTools] = useState(false);

  useEffect(() => {
    if (!showTools) return;

    const handlePointerDown = (e: PointerEvent) => {
      if (e.target instanceof Node && !toolsRef.current?.contains(e.target)) {
        setShowTools(false);
      }
    };
    const handleEscape = (e: globalThis.KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) {
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      setShowTools(false);
      toolsButtonRef.current?.focus();
    };
    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleEscape);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleEscape);
    };
  }, [showTools]);
  const cancelBlurRef = useRef(false);
  const cancelCustomBlurRef = useRef(false);
  const editorInputRef = useRef<HTMLInputElement | null>(null);
  const customEditorRef = useRef<HTMLInputElement | null>(null);
  const activeRowIdRef = useRef<number | null>(null);
  const balanceCommitInFlightRef = useRef(false);
  const customCommitInFlightRef = useRef(false);
  const confirmInFlightRef = useRef(false);
  const undoInFlightRef = useRef(false);
  const lockEpochRef = useRef(lockEpoch);
  const unmountedRef = useRef(false);
  const pendingLifecycleIdsRef = useRef<Set<number>>(new Set());
  const sortedRowsRef = useRef<AccountRowDto[]>([]);

  const [headerHeight, setHeaderHeight] = useState(36);
  const [localStatusFilter, setLocalStatusFilter] = useState<AccountStatusFilter>(() =>
    filter.include_closed ? "all" : "open",
  );
  const effectiveStatusFilter: AccountStatusFilter = statusFilter ?? localStatusFilter;
  const handleStatusFilterChange = useCallback(
    (next: AccountStatusFilter) => {
      if (onStatusFilterChange) {
        onStatusFilterChange(next);
      } else {
        setLocalStatusFilter(next);
        onFilterChange({
          ...filterRef.current,
          include_closed: filterNeedsClosedRows(next),
        });
      }
    },
    [onFilterChange, onStatusFilterChange],
  );
  const [filterValueInput, setFilterValueInput] = useState<string>(filter.filter_value ?? "");
  const [quickSearch, setQuickSearch] = useState<string>("");
  const hasActiveKindGroup = registerTab !== "all";
  const [localUndoStack, setLocalUndoStack] = useState<string[]>([]);
  const [undoBusy, setUndoBusy] = useState(false);
  const quickSearchInputRef = useRef<HTMLInputElement | null>(null);
  const filterRef = useRef(filter);
  const filterDebounceTimerRef = useRef<number | null>(null);
  const lastPropFilterValueRef = useRef<string>(filter.filter_value ?? "");

  const pushLocalUndoLabel = useCallback(
    (label: string) => {
      if (undoCount !== undefined) {
        return;
      }
      const MAX_UNDO_HISTORY = 50;
      setLocalUndoStack((prev) =>
        prev.length >= MAX_UNDO_HISTORY
          ? [...prev.slice(prev.length - (MAX_UNDO_HISTORY - 1)), label]
          : [...prev, label],
      );
    },
    [undoCount],
  );

  // Synchronously clear local quick-search, filter inputs, column panel, pending debounce timer, and local undo state whenever lockEpoch changes.
  useLayoutEffect(() => {
    lockEpochRef.current = lockEpoch;
    pendingLifecycleIdsRef.current.clear();
    balanceCommitInFlightRef.current = false;
    customCommitInFlightRef.current = false;
    confirmInFlightRef.current = false;
    undoInFlightRef.current = false;
    setUndoBusy(false);
    if (filterDebounceTimerRef.current !== null) {
      window.clearTimeout(filterDebounceTimerRef.current);
      filterDebounceTimerRef.current = null;
    }
    setQuickSearch("");
    setFilterValueInput("");
    lastPropFilterValueRef.current = "";
    setShowTools(false);
    setLocalUndoStack([]);
    setUndoBusy(false);
  }, [lockEpoch]);

  // Sync local filter input when filter_value is changed externally (e.g. Clear filters).
  useEffect(() => {
    const propVal = filter.filter_value ?? "";
    if (propVal !== lastPropFilterValueRef.current) {
      lastPropFilterValueRef.current = propVal;
      setFilterValueInput(propVal);
    }
  }, [filter.filter_value]);

  // Cleanup any pending filter debounce timer on unmount.
  useEffect(() => {
    unmountedRef.current = false;
    return () => {
      unmountedRef.current = true;
      if (filterDebounceTimerRef.current !== null) {
        window.clearTimeout(filterDebounceTimerRef.current);
        filterDebounceTimerRef.current = null;
      }
    };
  }, []);

  const collator = useMemo(() => getCachedCollator(locale), [locale]);
  const globalPersonFilter = useGlobalPersonFilter();
  const activePeople = useMemo(() => people.filter((p) => !p.archived), [people]);

  const accountCustomDefs = useMemo(
    () => customColumnDefs.filter((d) => d.register === "account"),
    [customColumnDefs],
  );
  const allColumns = useMemo(
    () => buildAllColumns(accountCustomDefs, collator),
    [accountCustomDefs, collator],
  );
  const columnById = useMemo(() => new Map(allColumns.map((c) => [c.id, c])), [allColumns]);
  const customValueMap = useMemo(() => {
    const m = new Map<string, string>();
    for (const v of customColumnValues) {
      if (v.value_text != null) {
        m.set(`${v.column_def_id}:${v.record_id}`, v.value_text);
      }
    }
    return m;
  }, [customColumnValues]);
  const customValuesByRow = useMemo(() => {
    const byRow = new Map<number, Map<number, string>>();
    for (const v of customColumnValues) {
      if (v.value_text != null) {
        let rowMap = byRow.get(v.record_id);
        if (!rowMap) {
          rowMap = new Map<number, string>();
          byRow.set(v.record_id, rowMap);
        }
        rowMap.set(v.column_def_id, v.value_text);
      }
    }
    return byRow;
  }, [customColumnValues]);
  const attachmentCountByAccount = useMemo(() => {
    const counts = new Map<number, number>();
    for (const att of attachmentsMeta) {
      if (att.record_table === "account") {
        counts.set(att.record_id, (counts.get(att.record_id) ?? 0) + 1);
      }
    }
    return counts;
  }, [attachmentsMeta]);

  const registerKey = `register:${registerTab}`;
  const layout = useMemo(
    () => normalizeLayout(allColumns, registerTab, savedLayout),
    [allColumns, registerTab, savedLayout],
  );
  const [showColumnMenu, setShowColumnMenu] = useState(false);
  const [scrolledX, setScrolledX] = useState(false);
  const [scrolledY, setScrolledY] = useState(false);
  const [dragWidth, setDragWidth] = useState<{ colId: string; width: number } | null>(null);
  const resizeCleanupRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    const scrollEl = scrollRef.current;
    const shellEl = gridRef.current;
    if (!scrollEl && !shellEl) {
      return;
    }
    let lastX = false;
    let lastY = false;
    const syncScroll = () => {
      const left = Math.max(scrollEl?.scrollLeft ?? 0, shellEl?.scrollLeft ?? 0);
      const top = Math.max(scrollEl?.scrollTop ?? 0, shellEl?.scrollTop ?? 0);
      const nextX = left > 1;
      const nextY = top > 1;
      if (nextX !== lastX) {
        lastX = nextX;
        setScrolledX(nextX);
      }
      if (nextY !== lastY) {
        lastY = nextY;
        setScrolledY(nextY);
      }
    };
    syncScroll();
    scrollEl?.addEventListener("scroll", syncScroll, { passive: true });
    shellEl?.addEventListener("scroll", syncScroll, { passive: true });
    return () => {
      scrollEl?.removeEventListener("scroll", syncScroll);
      shellEl?.removeEventListener("scroll", syncScroll);
    };
  }, []);

  useEffect(() => {
    return () => {
      resizeCleanupRef.current?.();
      resizeCleanupRef.current = null;
    };
  }, []);

  const effectiveWidths = useMemo(
    () => (dragWidth ? { ...layout.widths, [dragWidth.colId]: dragWidth.width } : layout.widths),
    [layout.widths, dragWidth],
  );

  const [activeCell, setActiveCell] = useState<{ rowIndex: number; colIndex: number }>({
    rowIndex: 0,
    colIndex: 0,
  });
  const activeCellRef = useRef(activeCell);

  const [editing, setEditing] = useState<EditingState | null>(null);
  const editingRef = useRef(editing);

  const [customEditing, setCustomEditing] = useState<CustomEditingState | null>(null);
  const customEditingRef = useRef(customEditing);

  const [invalidDrafts, setInvalidDrafts] = useState<Map<string, InvalidDraftEntry>>(
    () => new Map(),
  );
  const invalidDraftsRef = useRef(invalidDrafts);

  const customInvalidDraftsByRow = useMemo(() => {
    const byRow = new Map<number, Map<number, InvalidDraftEntry>>();
    for (const [key, entry] of invalidDrafts.entries()) {
      if (!key.startsWith("custom:")) continue;
      const parts = key.split(":");
      const defId = Number(parts[1]);
      const rowId = Number(parts[2]);
      if (Number.isInteger(defId) && Number.isInteger(rowId)) {
        let rowMap = byRow.get(rowId);
        if (!rowMap) {
          rowMap = new Map<number, InvalidDraftEntry>();
          byRow.set(rowId, rowMap);
        }
        rowMap.set(defId, entry);
      }
    }
    return byRow;
  }, [invalidDrafts]);

  const [customSort, setCustomSort] = useState<{ defId: number; desc: boolean } | null>(null);
  const [customFilter, setCustomFilter] = useState<{ defId: number; query: string } | null>(null);

  useLayoutEffect(() => {
    setEditing(null);
    setCustomEditing(null);
    setCustomFilter(null);
    setShowColumnMenu(false);
  }, [lockEpoch]);

  const [banner, setBanner] = useState<{ kind: "success" | "warning" | "error"; text: string } | null>(
    null,
  );
  const { handleError, openExternalUrl: handleOpenLogin } = useScreenActions({
    client,
    onLockedError,
    onBanner: setBanner,
    onConflict: onDataUpdated,
  });

  const setInvalidDraft = useCallback((key: string, entry: InvalidDraftEntry) => {
    setInvalidDrafts((prev) => {
      const next = new Map(prev);
      next.set(key, entry);
      return next;
    });
  }, []);

  const clearInvalidDraft = useCallback((key: string) => {
    setInvalidDrafts((prev) => {
      if (!prev.has(key)) {
        return prev;
      }
      const next = new Map(prev);
      next.delete(key);
      return next;
    });
  }, []);

  // Allowed non-secret filterable columns (defense-in-depth alongside Rust validation).
  const safeFilterableFields = useMemo(() => {
    const source =
      view.filterable_fields.length > 0
        ? view.filterable_fields
        : ["name", "kind", "bucket", "last_checked", "last4", "notes", "credit_limit", "annual_fee", "due_day"];
    return source.filter((f) => !SECRET_COLUMN_BLOCKLIST.has(f));
  }, [view.filterable_fields]);

  const visibleColumns = useMemo(() => {
    const hiddenSet = new Set(layout.hidden);
    return layout.order
      .filter((id) => id === "name" || !hiddenSet.has(id))
      .map((id) => columnById.get(id))
      .filter((c): c is ColumnDef => Boolean(c));
  }, [layout, columnById]);

  const columnMetrics = useMemo(() => {
    const offsets: Array<{ left: number; width: number }> = [];
    let acc = 0;
    for (const col of visibleColumns) {
      const width = effectiveWidths[col.id] ?? col.defaultWidth;
      offsets.push({ left: acc, width });
      acc += width;
    }
    return {
      offsets,
      totalWidth: acc,
      frozenWidth: offsets[0]?.width ?? 0,
    };
  }, [visibleColumns, effectiveWidths]);
  const totalWidth = columnMetrics.totalWidth;

  const activeCustomSortDef = useMemo(
    () => (customSort ? accountCustomDefs.find((d) => d.id === customSort.defId) ?? null : null),
    [accountCustomDefs, customSort],
  );

  const activeCustomFilterDef = useMemo(
    () => (customFilter ? accountCustomDefs.find((d) => d.id === customFilter.defId) ?? null : null),
    [accountCustomDefs, customFilter],
  );

  const hasActiveCustomFilter = Boolean(
    activeCustomFilterDef && customFilter && customFilter.query.trim().length > 0,
  );
  const trimmedQuickSearch = quickSearch.trim();
  const hasActiveQuickSearch = trimmedQuickSearch.length > 0;

  const filterByRegisterSearch = useCallback((source: AccountRowDto[]) => {
    let rows = source;
    if (activeCustomFilterDef && customFilter && customFilter.query.trim().length > 0) {
      const needle = customFilter.query.trim().toLowerCase();
      rows = rows.filter((row) => {
        const raw = customValueMap.get(`${activeCustomFilterDef.id}:${row.id}`);
        if (raw == null) {
          return false;
        }
        if (activeCustomFilterDef.col_type === "money") {
          const formatted = formatMoney(raw, reportingCurrency, reportingScale).toLowerCase();
          const editable = minorUnitsToEditableString(raw, reportingScale).toLowerCase();
          return (
            raw.toLowerCase().includes(needle) ||
            formatted.includes(needle) ||
            editable.includes(needle)
          );
        }
        if (activeCustomFilterDef.col_type === "boolean") {
          const localized = (
            raw === "true" ? t("ccol-bool-true") : t("ccol-bool-false")
          ).toLowerCase();
          return raw.toLowerCase() === needle || localized.includes(needle);
        }
        return raw.toLowerCase().includes(needle);
      });
    }
    if (trimmedQuickSearch.length > 0) {
      const needle = trimmedQuickSearch.toLowerCase();
      rows = rows.filter((row) => {
        if (row.name.toLowerCase().includes(needle)) return true;
        if (row.owner_names.some((owner) => owner.toLowerCase().includes(needle))) return true;
        if (row.last4 && row.last4.toLowerCase().includes(needle)) return true;
        if (row.notes && row.notes.toLowerCase().includes(needle)) return true;
        if (row.kind.toLowerCase().includes(needle)) return true;
        if (localizeKind(row.kind, t).toLowerCase().includes(needle)) return true;
        if (row.currency.toLowerCase().includes(needle)) return true;
        return false;
      });
    }
    return rows;
  }, [
    activeCustomFilterDef,
    customFilter,
    trimmedQuickSearch,
    customValueMap,
    formatMoney,
    reportingCurrency,
    reportingScale,
    t,
  ]);

  const rowsBeforeZeroAndStatusFilter = useMemo(
    () => filterByRegisterSearch(view.rows),
    [filterByRegisterSearch, view.rows],
  );

  const rowsBeforeStatusFilter = useMemo(
    () =>
      showZeroBalances
        ? rowsBeforeZeroAndStatusFilter
        : rowsBeforeZeroAndStatusFilter.filter((row) => !isZeroMinorBalance(row.balance_minor)),
    [rowsBeforeZeroAndStatusFilter, showZeroBalances],
  );

  const hiddenZeroCount = useMemo(() => {
    if (showZeroBalances) {
      return 0;
    }
    let count = 0;
    for (const row of rowsBeforeZeroAndStatusFilter) {
      if (
        matchesStatusFilter(isClosedOnDate(row.closed_on, today), effectiveStatusFilter) &&
        isZeroMinorBalance(row.balance_minor) &&
        (registerTab === "all" || classifyRegisterKindGroup(row.kind) === registerTab)
      ) {
        count += 1;
      }
    }
    return count;
  }, [effectiveStatusFilter, registerTab, rowsBeforeZeroAndStatusFilter, showZeroBalances, today]);

  const statusCounts = useMemo(
    () =>
      computeStatusCounts(
        registerTab === "all"
          ? rowsBeforeStatusFilter
          : filterRegisterRowsByKindGroup(rowsBeforeStatusFilter, registerTab),
        (row) => isClosedOnDate(row.closed_on, today),
        effectiveStatusFilter,
        Boolean(filter.include_closed) || filterNeedsClosedRows(effectiveStatusFilter),
      ),
    [rowsBeforeStatusFilter, registerTab, today, effectiveStatusFilter, filter.include_closed],
  );

  const rowsBeforeKindFilter = useMemo(
    () =>
      rowsBeforeStatusFilter.filter((row) =>
        matchesStatusFilter(isClosedOnDate(row.closed_on, today), effectiveStatusFilter),
      ),
    [rowsBeforeStatusFilter, today, effectiveStatusFilter],
  );

  const personId = globalPersonFilter ? globalPersonFilter.selectedPersonId : filter.person_id ?? null;
  const { include_closed, include_entities, bucket, as_of, filter_field, filter_value } = filter;
  const includeClosed = Boolean(include_closed) || filterNeedsClosedRows(effectiveStatusFilter);
  const countFilter = useMemo<RegisterFilterDto>(() => ({
    person_id: null,
    include_closed: includeClosed,
    include_entities: include_entities !== false,
    bucket,
    as_of,
    filter_field,
    filter_value,
  }), [includeClosed, include_entities, bucket, as_of, filter_field, filter_value]);
  const [unfilteredCountRows, setUnfilteredCountRows] = useState<{
    filter: RegisterFilterDto;
    rows: AccountRowDto[];
    epoch: number;
  } | null>(null);
  const reportPersonCounts = globalPersonFilter !== null;
  useEffect(() => {
    if (!reportPersonCounts || personId === null) {
      setUnfilteredCountRows(null);
      return;
    }
    let current = true;
    void client.listAccounts(countFilter).then(({ rows }) => {
      if (current) setUnfilteredCountRows({ filter: countFilter, rows, epoch: lockEpoch });
    }, () => {
      if (current) setUnfilteredCountRows(null);
    });
    return () => { current = false; };
  }, [client, countFilter, personId, lockEpoch, reportPersonCounts, view.rows]);
  const countRows = personId === null ? view.rows
    : unfilteredCountRows?.filter === countFilter && unfilteredCountRows.epoch === lockEpoch
      ? unfilteredCountRows.rows : null;
  const personCounts = useMemo(() => {
    if (!reportPersonCounts || !countRows) return null;
    const counts = new Map<number, number>();
    const rows = filterRegisterRowsByKindGroup(filterByRegisterSearch(countRows), registerTab).filter((row) =>
      matchesStatusFilter(isClosedOnDate(row.closed_on, today), effectiveStatusFilter) &&
      (showZeroBalances || !isZeroMinorBalance(row.balance_minor)),
    );
    let total = 0;
    for (const row of rows) {
      if (ignoredPeople?.size && row.owner_ids.length && row.owner_ids.every((id) => ignoredPeople.has(id))) continue;
      total += 1;
      for (const ownerId of row.owner_ids) counts.set(ownerId, (counts.get(ownerId) ?? 0) + 1);
    }
    return { total, counts };
  }, [countRows, effectiveStatusFilter, filterByRegisterSearch, ignoredPeople, registerTab, reportPersonCounts, showZeroBalances, today]);
  useReportGlobalPersonCounts(personCounts?.total, personCounts?.counts);

  const kindCounts = useMemo(() => computeRegisterKindCounts(rowsBeforeKindFilter), [rowsBeforeKindFilter]);
  const sortedRows = useMemo(() => {
    const rows = filterRegisterRowsByKindGroup(rowsBeforeKindFilter, registerTab);

    if (activeCustomSortDef && customSort) {
      return rows.sort((a, b) =>
        compareByCustomDef(a, b, activeCustomSortDef, customValueMap, customSort.desc, collator),
      );
    }

    const sortField =
      filter.sort_by && !SECRET_COLUMN_BLOCKLIST.has(filter.sort_by)
        ? filter.sort_by
        : "name";
    const desc = Boolean(filter.sort_desc);
    return rows.sort((a, b) => compareByField(a, b, sortField, desc, collator));
  }, [
    rowsBeforeKindFilter,
    registerTab,
    activeCustomSortDef,
    customSort,
    customValueMap,
    filter.sort_by,
    filter.sort_desc,
    collator,
  ]);

  // Measure sticky header height synchronously in useLayoutEffect to avoid post-paint render storms.
  useLayoutEffect(() => {
    const h = headerRef.current?.offsetHeight ?? 0;
    if (h > 0 && h !== headerHeight) {
      setHeaderHeight(h);
    }
  }, [headerHeight, visibleColumns.length]);

  const rowHeight =
    viewMode === "spreadsheet"
      ? Math.min(30, DENSITY_ROW_HEIGHTS[density])
      : DENSITY_ROW_HEIGHTS[density] + 10;

  const rowVirtualizer = useVirtualizer({
    count: sortedRows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => rowHeight,
    overscan: 8,
    scrollMargin: headerHeight,
    scrollPaddingStart: headerHeight,
    initialRect: { width: 1200, height: 600 },
  });

  const prevMeasureKeyRef = useRef(`${rowHeight}:${headerHeight}`);
  useLayoutEffect(() => {
    const key = `${rowHeight}:${headerHeight}`;
    if (prevMeasureKeyRef.current !== key) {
      prevMeasureKeyRef.current = key;
      rowVirtualizer.measure();
    }
  }, [rowHeight, headerHeight, rowVirtualizer]);

  const virtualItems = rowVirtualizer.getVirtualItems();
  const virtualItemsRef = useRef(virtualItems);
  useLayoutEffect(() => {
    filterRef.current = filter;
    activeCellRef.current = activeCell;
    editingRef.current = editing;
    customEditingRef.current = customEditing;
    invalidDraftsRef.current = invalidDrafts;
    virtualItemsRef.current = virtualItems;
    sortedRowsRef.current = sortedRows;
    lockEpochRef.current = lockEpoch;
  });
  const firstVirtualIdx = virtualItems.length > 0 ? virtualItems[0]!.index : -1;
  const lastVirtualIdx =
    virtualItems.length > 0 ? virtualItems[virtualItems.length - 1]!.index : -1;
  const virtualCount = virtualItems.length;

  // Clamp activeCell whenever filtered rows or visible columns shrink, preserving
  // the selected row ID when it remains present in the filtered list.
  useEffect(() => {
    setActiveCell((prev) => {
      const maxCol = Math.max(0, visibleColumns.length - 1);
      const nextCol = Math.max(0, Math.min(prev.colIndex, maxCol));
      if (sortedRows.length === 0) {
        activeRowIdRef.current = null;
        if (prev.rowIndex === 0 && prev.colIndex === 0) {
          return prev;
        }
        return { rowIndex: 0, colIndex: 0 };
      }

      let nextRow = prev.rowIndex;
      if (activeRowIdRef.current !== null) {
        const foundIdx = sortedRows.findIndex((r) => r.id === activeRowIdRef.current);
        if (foundIdx >= 0) {
          nextRow = foundIdx;
        } else {
          nextRow = Math.min(prev.rowIndex, sortedRows.length - 1);
        }
      } else {
        nextRow = Math.min(prev.rowIndex, sortedRows.length - 1);
      }
      nextRow = Math.max(0, nextRow);
      activeRowIdRef.current = sortedRows[nextRow]?.id ?? null;

      if (nextRow === prev.rowIndex && nextCol === prev.colIndex) {
        return prev;
      }
      return { rowIndex: nextRow, colIndex: nextCol };
    });
  }, [sortedRows, visibleColumns.length]);

  const editingRowId = editing?.rowId ?? null;
  const customEditingRowId = customEditing?.rowId ?? null;
  const customEditingDefId = customEditing?.defId ?? null;

  // If virtual scroll unmounts the currently edited row (or filter hides it),
  // preserve any invalid/in-progress draft and clear active editing so keyboard nav never deadlocks.
  useEffect(() => {
    if (editingRowId === null && customEditingRowId === null) {
      return;
    }
    const mountedRowIds = new Set<number>();
    for (const vItem of virtualItemsRef.current) {
      const row = sortedRows[vItem.index];
      if (row) {
        mountedRowIds.add(row.id);
      }
    }
    const currentEditing = editingRef.current;
    if (currentEditing && !mountedRowIds.has(currentEditing.rowId)) {
      if (currentEditing.invalid) {
        setInvalidDraft(balanceDraftKey(currentEditing.rowId), {
          value: currentEditing.value,
          baseVersion: currentEditing.baseVersion,
        });
      }
      setEditing(null);
    }
    const currentCustom = customEditingRef.current;
    if (currentCustom && !mountedRowIds.has(currentCustom.rowId)) {
      if (currentCustom.invalid) {
        setInvalidDraft(customDraftKey(currentCustom.defId, currentCustom.rowId), {
          value: currentCustom.value,
          baseVersion: currentCustom.baseVersion,
        });
      }
      setCustomEditing(null);
    }
  }, [
    firstVirtualIdx,
    lastVirtualIdx,
    virtualCount,
    sortedRows,
    editingRowId,
    customEditingRowId,
    customEditingDefId,
    setInvalidDraft,
  ]);

  const scrollColumnIntoView = useCallback(
    (colIndex: number) => {
      const scroller = scrollRef.current;
      if (!scroller || colIndex <= 0 || colIndex >= columnMetrics.offsets.length) {
        return;
      }
      const colMetric = columnMetrics.offsets[colIndex]!;
      const colLeft = colMetric.left;
      const colRight = colLeft + colMetric.width;
      const frozenWidth = columnMetrics.frozenWidth;
      const visibleLeft = scroller.scrollLeft + frozenWidth;
      const visibleRight = scroller.scrollLeft + scroller.clientWidth;

      if (colLeft < visibleLeft) {
        scroller.scrollLeft = Math.max(0, colLeft - frozenWidth);
      } else if (scroller.clientWidth > 0 && colRight > visibleRight) {
        scroller.scrollLeft = Math.max(0, colRight - scroller.clientWidth);
      }
    },
    [columnMetrics],
  );

  // Coalesce navigation scroll adjustments into a single post-commit layout phase
  // so Up/Down never triggers horizontal layout reads and Left/Right never calls scrollToIndex.
  const pendingScrollRef = useRef<{ row: number | null; col: number | null }>({
    row: null,
    col: null,
  });

  useLayoutEffect(() => {
    const pending = pendingScrollRef.current;
    if (pending.row === null && pending.col === null) {
      return;
    }
    const targetRow = pending.row;
    const targetCol = pending.col;
    pending.row = null;
    pending.col = null;

    if (targetRow !== null) {
      rowVirtualizer.scrollToIndex(targetRow, { align: "auto" });
    }
    if (targetCol !== null) {
      scrollColumnIntoView(targetCol);
    }
  }, [activeCell, rowVirtualizer, scrollColumnIntoView]);

  useEffect(() => {
    if (highlightedRowId !== null && highlightedRowId !== undefined) {
      const idx = sortedRows.findIndex((r) => r.id === highlightedRowId);
      if (idx >= 0) {
        activeRowIdRef.current = highlightedRowId;
        pendingScrollRef.current.row = idx;
        setActiveCell((prev) => ({ rowIndex: idx, colIndex: prev.colIndex }));
      }
    }
  }, [highlightedRowId, sortedRows]);

  useEffect(() => {
    if (editingRowId !== null && editorInputRef.current) {
      editorInputRef.current.focus();
    }
  }, [editingRowId]);

  useEffect(() => {
    if (customEditingRowId !== null && customEditorRef.current) {
      customEditorRef.current.focus();
    }
  }, [customEditingRowId, customEditingDefId]);

  const activePerson = useMemo(
    () => people.find((p) => p.id === filter.person_id) ?? null,
    [people, filter.person_id],
  );

  const hasActiveColumnFilter = Boolean(
    filter.filter_field && filter.filter_value && filter.filter_value.trim().length > 0,
  );

  const isFiltered = Boolean(
    hasActiveQuickSearch ||
      hasActiveKindGroup ||
      filter.person_id != null ||
      hasActiveColumnFilter ||
      hasActiveCustomFilter ||
      (filter.kinds && filter.kinds.length > 0) ||
      effectiveStatusFilter !== "open" ||
      filter.include_closed ||
      filter.include_entities === false,
  );

  const narrowsCardRows =
    hasActiveQuickSearch || hasActiveCustomFilter || effectiveStatusFilter === "closed" || !showZeroBalances;
  const effectiveFooter = useMemo<FooterDto>(() => {
    if (!narrowsCardRows && registerTab === "all") {
      return view.footer;
    }
    const filtered = computeFilteredFooter(
      sortedRows,
      view.footer,
      filter.person_id,
      reportingCurrency,
      today,
    );
    if (!narrowsCardRows && registerTab === "cards") {
      // The backend has FX quotes for card limits and fees. This tab keeps every visible card.
      return {
        ...filtered,
        credit_limit_total_minor: view.footer.credit_limit_total_minor,
        pending_total_minor: view.footer.pending_total_minor,
        annual_fee_total_minor: view.footer.annual_fee_total_minor,
        open_card_balance_total_minor: view.footer.open_card_balance_total_minor,
      };
    }
    return filtered;
  }, [narrowsCardRows, registerTab, sortedRows, view.footer, filter.person_id, reportingCurrency, today]);

  const updateLayout = useCallback(
    (next: RegisterLayoutDto) => {
      onSaveLayout(registerKey, next);
    },
    [onSaveLayout, registerKey],
  );

  const handleResetLayout = useCallback(() => {
    updateLayout(defaultLayout(allColumns, registerTab));
  }, [allColumns, registerTab, updateLayout]);

  const handleApplyPreset = useCallback(
    (preset: ColumnLayoutPreset) => {
      if (preset === "all") {
        updateLayout({ ...layout, hidden: [] });
        return;
      }
      const keepSet =
        preset === "compact" ? COMPACT_PRESET_COLUMNS : RECONCILIATION_PRESET_COLUMNS;
      const nextHidden = layout.order.filter((colId) => colId !== "name" && !keepSet.has(colId));
      updateLayout({ ...layout, hidden: nextHidden });
    },
    [layout, updateLayout],
  );

  const handleCloseColumnMenu = useCallback(() => {
    setShowColumnMenu(false);
    toolsButtonRef.current?.focus();
  }, []);

  const toggleColumnVisibility = useCallback(
    (colId: string) => {
      if (colId === "name") {
        return;
      }
      const hiddenSet = new Set(layout.hidden);
      if (hiddenSet.has(colId)) {
        hiddenSet.delete(colId);
      } else {
        hiddenSet.add(colId);
      }
      updateLayout({ ...layout, hidden: Array.from(hiddenSet) });
    },
    [layout, updateLayout],
  );

  const moveColumn = useCallback(
    (colId: string, delta: -1 | 1) => {
      if (colId === "name") {
        return;
      }
      const idx = layout.order.indexOf(colId);
      const target = idx + delta;
      if (idx <= 0 || target <= 0 || target >= layout.order.length) {
        return;
      }
      const nextOrder = [...layout.order];
      const [item] = nextOrder.splice(idx, 1);
      if (item) {
        nextOrder.splice(target, 0, item);
        updateLayout({ ...layout, order: nextOrder });
      }
    },
    [layout, updateLayout],
  );

  const resizeColumn = useCallback(
    (colId: string, widthPx: number) => {
      const clamped = Math.max(70, Math.min(600, Math.round(widthPx)));
      updateLayout({
        ...layout,
        widths: { ...layout.widths, [colId]: clamped },
      });
    },
    [layout, updateLayout],
  );

  const resetColumnWidth = useCallback(
    (colId: string) => {
      const nextWidths = { ...layout.widths };
      delete nextWidths[colId];
      updateLayout({
        ...layout,
        widths: nextWidths,
      });
    },
    [layout, updateLayout],
  );

  const startColumnResize = useCallback(
    (e: ReactMouseEvent<HTMLDivElement>, colId: string, startWidth: number) => {
      if (e.button !== 0) {
        return;
      }
      e.stopPropagation();
      e.preventDefault();
      resizeCleanupRef.current?.();

      const startX = e.clientX;
      let latestWidth = startWidth;
      let moved = false;

      const handleMouseMove = (moveEvent: MouseEvent) => {
        const delta = moveEvent.clientX - startX;
        if (delta !== 0) {
          moved = true;
        }
        latestWidth = Math.max(70, Math.min(600, Math.round(startWidth + delta)));
        setDragWidth({ colId, width: latestWidth });
      };

      const cleanup = () => {
        window.removeEventListener("mousemove", handleMouseMove);
        window.removeEventListener("mouseup", handleMouseUp);
        resizeCleanupRef.current = null;
      };

      const handleMouseUp = () => {
        cleanup();
        setDragWidth(null);
        if (moved && latestWidth !== startWidth) {
          resizeColumn(colId, latestWidth);
        }
      };

      resizeCleanupRef.current = cleanup;
      window.addEventListener("mousemove", handleMouseMove);
      window.addEventListener("mouseup", handleMouseUp);
    },
    [resizeColumn],
  );

  const handleSortClick = (sortField?: string) => {
    if (!sortField || SECRET_COLUMN_BLOCKLIST.has(sortField)) {
      return;
    }
    const customDefId = parseCustomColumnId(sortField);
    if (customDefId !== null) {
      setCustomSort((prev) =>
        prev && prev.defId === customDefId
          ? { defId: customDefId, desc: !prev.desc }
          : { defId: customDefId, desc: false },
      );
      return;
    }
    setCustomSort(null);
    const current = filter.sort_by ?? "name";
    const nextDesc =
      current === sortField ? !filter.sort_desc : DESC_FIRST_SORT_FIELDS.has(sortField);
    onFilterChange({
      ...filter,
      sort_by: sortField,
      sort_desc: nextDesc,
    });
  };

  const startCustomEdit = useCallback(
    (row: AccountRowDto, def: CustomColumnDefDto, seedValue?: string) => {
      if (readOnly) {
        return;
      }
      const key = customDraftKey(def.id, row.id);
      const preserved = invalidDraftsRef.current.get(key);
      const currentRaw = customValueMap.get(`${def.id}:${row.id}`) ?? "";
      const hideBaseline = strictNoPeek && def.col_type === "money" && seedValue === undefined && preserved === undefined;
      const initial = hideBaseline
        ? ""
        : seedValue !== undefined
          ? seedValue
          : preserved !== undefined
            ? preserved.value
            : def.col_type === "money" && currentRaw
              ? minorUnitsToEditableString(currentRaw, reportingScale)
              : currentRaw;
      const baseVersion =
        seedValue === undefined && preserved !== undefined
          ? preserved.baseVersion
          : row.version;
      setEditing(null);
      setCustomEditing({
        rowId: row.id,
        defId: def.id,
        value: initial,
        baseVersion,
        invalid: seedValue === undefined && preserved !== undefined,
        maskedBlank: hideBaseline,
      });
      setBanner(null);
    },
    [customValueMap, readOnly, reportingScale, strictNoPeek],
  );

  const commitCustomEdit = useCallback(
    async (
      row: AccountRowDto,
      def: CustomColumnDefDto,
      rawValue: string,
      baseVersion: number,
      opts?: { closeOnInvalid?: boolean; restoreGridFocus?: boolean },
    ): Promise<boolean> => {
      if (customCommitInFlightRef.current) {
        return false;
      }
      const key = customDraftKey(def.id, row.id);
      const trimmed = rawValue.trim();
      let payloadText: string | null = null;

      if (rawValue.length > 0 && trimmed.length > 0) {
        if (def.col_type === "money") {
          const parsed = parseBalanceExpressionToMinor(rawValue, reportingScale, locale);
          if (!parsed.ok) {
            setInvalidDraft(key, { value: rawValue, baseVersion });
            if (opts?.closeOnInvalid) {
              setCustomEditing(null);
            } else {
              setCustomEditing({
                rowId: row.id,
                defId: def.id,
                value: rawValue,
                baseVersion,
                invalid: true,
              });
            }
            setBanner({
              kind: "error",
              text:
                parsed.multiCell
                  ? t("register-invalid-money-multicell")
                  : t("ccol-value-invalid", { column: def.name }),
            });
            return false;
          }
          payloadText = parsed.minor.toString();
        } else {
          payloadText = trimmed;
        }
      } else if (
        def.col_type === "money" &&
        (rawValue.includes("\t") || rawValue.includes("\r") || rawValue.includes("\n"))
      ) {
        setInvalidDraft(key, { value: rawValue, baseVersion });
        if (opts?.closeOnInvalid) {
          setCustomEditing(null);
        } else {
          setCustomEditing({
            rowId: row.id,
            defId: def.id,
            value: rawValue,
            baseVersion,
            invalid: true,
          });
        }
        setBanner({ kind: "error", text: t("register-invalid-money-multicell") });
        return false;
      }

      customCommitInFlightRef.current = true;
      const opEpoch = lockEpochRef.current;
      try {
        const saved = await client.setCustomColumnValue({
          column_def_id: def.id,
          record_id: row.id,
          value_text: payloadText,
          expected_version: baseVersion,
        });
        if (unmountedRef.current || lockEpochRef.current !== opEpoch) {
          return false;
        }
        clearInvalidDraft(key);
        setCustomEditing(null);
        pushLocalUndoLabel(`${row.name} (${def.name})`);
        setBanner({
          kind: "success",
          text:
            payloadText === null
              ? t("ccol-value-cleared", { column: def.name, row: row.name })
              : t("ccol-value-saved", { column: def.name, row: row.name }),
        });
        if (onCustomValueSaved) {
          onCustomValueSaved(def.id, row.id, saved, baseVersion + 1);
        } else {
          await onDataUpdated();
        }
        if (unmountedRef.current || lockEpochRef.current !== opEpoch) {
          return false;
        }
        if (opts?.restoreGridFocus) {
          gridRef.current?.focus();
        }
        return true;
      } catch (err) {
        if (unmountedRef.current || lockEpochRef.current !== opEpoch) {
          return false;
        }
        const ipcErr = normalizeIpcError(err);
        if (ipcErr.code === "locked") {
          onLockedError();
          return false;
        }
        if (ipcErr.code === "conflict") {
          clearInvalidDraft(key);
          setCustomEditing(null);
          setBanner(null);
          await onDataUpdated();
          return false;
        }
        setInvalidDraft(key, { value: rawValue, baseVersion });
        if (opts?.closeOnInvalid) {
          setCustomEditing(null);
        } else {
          setCustomEditing({
            rowId: row.id,
            defId: def.id,
            value: rawValue,
            baseVersion,
            invalid: true,
          });
        }
        setBanner({ kind: "error", text: t("ccol-value-invalid", { column: def.name }) });
        return false;
      } finally {
        customCommitInFlightRef.current = false;
      }
    },
    [
      clearInvalidDraft,
      client,
      locale,
      onCustomValueSaved,
      onDataUpdated,
      onLockedError,
      pushLocalUndoLabel,
      reportingScale,
      setInvalidDraft,
      t,
    ],
  );

  const startBalanceEdit = useCallback(
    (row: AccountRowDto, seedValue?: string) => {
      if (readOnly) {
        return;
      }
      const key = balanceDraftKey(row.id);
      const preserved = invalidDraftsRef.current.get(key);
      const scale = row.currency_scale ?? defaultCurrencyScale(row.currency);
      const hideBaseline = strictNoPeek && seedValue === undefined && preserved === undefined;
      const initial = hideBaseline
        ? ""
        : seedValue !== undefined
          ? seedValue
          : preserved !== undefined
            ? preserved.value
            : minorUnitsToEditableString(row.balance_minor, scale);
      const baseVersion =
        seedValue === undefined && preserved !== undefined
          ? preserved.baseVersion
          : row.version;
      const baseRow =
        seedValue === undefined && preserved?.baseRow !== undefined
          ? preserved.baseRow
          : row;
      setCustomEditing(null);
      setEditing({
        rowId: row.id,
        value: initial,
        baseVersion,
        baseRow,
        invalid: seedValue === undefined && preserved !== undefined,
        maskedBlank: hideBaseline,
      });
      setBanner(null);
    },
    [readOnly, strictNoPeek],
  );

  const commitBalanceEdit = useCallback(
    async (
      row: AccountRowDto,
      rawValue: string,
      baseVersion: number,
      opts?: { closeOnInvalid?: boolean; restoreGridFocus?: boolean; baseRow?: AccountRowDto },
    ): Promise<boolean> => {
      if (balanceCommitInFlightRef.current) {
        return false;
      }
      const key = balanceDraftKey(row.id);
      const baselineRow = opts?.baseRow ?? (row.version === baseVersion ? row : undefined);
      const scaleRow = baselineRow ?? row;
      const trimmed = rawValue.trim();
      const scale = scaleRow.currency_scale ?? defaultCurrencyScale(scaleRow.currency);
      let amountMinor: string | null = null;

      if (rawValue.length > 0 && trimmed.length > 0) {
        const parsed = parseBalanceExpressionToMinor(rawValue, scale, locale);
        if (!parsed.ok) {
          // SPEC.md sec 6 / PLAN.md Task 7 Step 3: invalid money stays in cell without writing.
          setInvalidDraft(key, { value: rawValue, baseVersion, baseRow: baselineRow });
          if (opts?.closeOnInvalid) {
            setEditing(null);
          } else {
            setEditing({
              rowId: row.id,
              value: rawValue,
              baseVersion,
              baseRow: scaleRow,
              invalid: true,
            });
          }
          setBanner({
            kind: "error",
            text: parsed.multiCell
              ? t("register-invalid-money-multicell")
              : t("register-invalid-money"),
          });
          return false;
        }
        amountMinor = parsed.minor.toString();
      } else if (rawValue.includes("\t") || rawValue.includes("\r") || rawValue.includes("\n")) {
        setInvalidDraft(key, { value: rawValue, baseVersion, baseRow: baselineRow });
        if (opts?.closeOnInvalid) {
          setEditing(null);
        } else {
          setEditing({
            rowId: row.id,
            value: rawValue,
            baseVersion,
            baseRow: scaleRow,
            invalid: true,
          });
        }
        setBanner({ kind: "error", text: t("register-invalid-money-multicell") });
        return false;
      }

      balanceCommitInFlightRef.current = true;
      const opEpoch = lockEpochRef.current;
      try {
        const res = await client.saveBalance({
          account_id: row.id,
          expected_version: baseVersion,
          idempotency_key: createIdempotencyKey(),
          edit: {
            kind: "set",
            amount_minor: amountMinor,
            as_of: today,
          },
        }, baselineRow);
        if (unmountedRef.current || lockEpochRef.current !== opEpoch) {
          return false;
        }
        if (res.outcome === "conflict") {
          clearInvalidDraft(key);
          setEditing(null);
          setBanner(null);
          if (onBalanceSaved) {
            onBalanceSaved(res);
          } else {
            await onDataUpdated();
          }
          if (opts?.restoreGridFocus) {
            gridRef.current?.focus();
          }
          return false;
        }
        clearInvalidDraft(key);
        setEditing(null);
        if (res.outcome === "applied" || res.outcome === "confirmed") {
          pushLocalUndoLabel(res.row.name);
        }
        if (amountMinor === null) {
          setBanner({ kind: "success", text: t("review-saved-cleared", { name: row.name }) });
        } else {
          setBanner({ kind: "success", text: t("review-saved-applied", { name: row.name }) });
        }
        if (onBalanceSaved) {
          onBalanceSaved(res);
        } else {
          await onDataUpdated();
        }
        if (unmountedRef.current || lockEpochRef.current !== opEpoch) {
          return false;
        }
        if (opts?.restoreGridFocus) {
          gridRef.current?.focus();
        }
        return true;
      } catch (err) {
        if (!unmountedRef.current && lockEpochRef.current === opEpoch && !isStaleSessionError(err)) {
          handleError(err);
        }
        return false;
      } finally {
        if (lockEpochRef.current === opEpoch) {
          balanceCommitInFlightRef.current = false;
        }
      }
    },
    [
      clearInvalidDraft,
      client,
      formatMoney,
      handleError,
      locale,
      onBalanceSaved,
      onDataUpdated,
      pushLocalUndoLabel,
      setInvalidDraft,
      t,
      today,
    ],
  );

  const handleConfirmUnchanged = useCallback(
    async (row: AccountRowDto) => {
      if (confirmInFlightRef.current) {
        return;
      }
      const opEpoch = lockEpochRef.current;
      confirmInFlightRef.current = true;
      try {
        const res = await client.saveBalance({
          account_id: row.id,
          expected_version: row.version,
          idempotency_key: createIdempotencyKey(),
          edit: { kind: "confirm_unchanged" },
        }, row);
        if (unmountedRef.current || lockEpochRef.current !== opEpoch) {
          return;
        }
        if (res.outcome === "conflict") {
          setBanner(null);
        } else {
          if (res.outcome === "applied" || res.outcome === "confirmed") {
            pushLocalUndoLabel(res.row.name);
          }
          setBanner({ kind: "success", text: t("review-saved-confirmed", { name: row.name }) });
        }
        if (onBalanceSaved) {
          onBalanceSaved(res);
        } else {
          await onDataUpdated();
        }
      } catch (err) {
        if (!unmountedRef.current && lockEpochRef.current === opEpoch && !isStaleSessionError(err)) {
          handleError(err);
        }
      } finally {
        if (lockEpochRef.current === opEpoch) {
          confirmInFlightRef.current = false;
        }
      }
    },
    [client, handleError, onBalanceSaved, onDataUpdated, pushLocalUndoLabel, t],
  );

  const releaseLifecycle = useCallback((rowId: number, opEpoch: number) => {
    if (lockEpochRef.current === opEpoch) {
      pendingLifecycleIdsRef.current.delete(rowId);
    }
  }, []);

  const settleLifecycleRefresh = useCallback(
    async (opEpoch: number): Promise<boolean> => {
      try {
        await onDataUpdated();
      } catch (refreshErr) {
        if (unmountedRef.current || lockEpochRef.current !== opEpoch) {
          return false;
        }
        if (normalizeIpcError(refreshErr).code === "locked") {
          onLockedError();
          return false;
        }
      }
      return !unmountedRef.current && lockEpochRef.current === opEpoch;
    },
    [onDataUpdated, onLockedError],
  );

  const handleReopenAccountFromMenu = useCallback(
    async (row: AccountRowDto) => {
      if (readOnly || pendingLifecycleIdsRef.current.has(row.id)) {
        return;
      }
      pendingLifecycleIdsRef.current.add(row.id);
      const opEpoch = lockEpochRef.current;
      try {
        await client.reopenAccount(row.id, row.version);
        if (unmountedRef.current || lockEpochRef.current !== opEpoch) {
          return;
        }
        const stillCurrent = await settleLifecycleRefresh(opEpoch);
        if (!stillCurrent || unmountedRef.current || lockEpochRef.current !== opEpoch) {
          return;
        }
        pushToast({
          kind: "success",
          text: t("review-reopened-success", { name: row.name }),
        });
      } catch (err) {
        if (unmountedRef.current || lockEpochRef.current !== opEpoch) {
          return;
        }
        handleError(err);
      } finally {
        releaseLifecycle(row.id, opEpoch);
      }
    },
    [client, handleError, pushToast, readOnly, releaseLifecycle, settleLifecycleRefresh, t],
  );

  const handleCloseAccountFromMenu = useCallback(
    async (row: AccountRowDto) => {
      if (readOnly || pendingLifecycleIdsRef.current.has(row.id)) {
        return;
      }
      pendingLifecycleIdsRef.current.add(row.id);
      const opEpoch = lockEpochRef.current;
      try {
        const closedRow = await client.closeAccount(row.id, today, row.version);
        if (unmountedRef.current || lockEpochRef.current !== opEpoch) {
          return;
        }
        const stillCurrent = await settleLifecycleRefresh(opEpoch);
        if (!stillCurrent || unmountedRef.current || lockEpochRef.current !== opEpoch) {
          return;
        }
        pushToast({
          kind: "success",
          text: t("review-closed-success", { name: row.name }),
          actionLabel: t("review-reopen-account"),
          onAction: () => {
            if (unmountedRef.current || lockEpochRef.current !== opEpoch) {
              return;
            }
            void handleReopenAccountFromMenu(closedRow);
          },
          durationMs: 6000,
        });
      } catch (err) {
        if (unmountedRef.current || lockEpochRef.current !== opEpoch) {
          return;
        }
        handleError(err);
      } finally {
        releaseLifecycle(row.id, opEpoch);
      }
    },
    [
      client,
      handleError,
      handleReopenAccountFromMenu,
      pushToast,
      readOnly,
      releaseLifecycle,
      settleLifecycleRefresh,
      t,
      today,
    ],
  );

  const buildRegisterRowMenuEntries = useCallback(
    (row: AccountRowDto) =>
      buildAccountContextMenuEntries({
        account: row,
        today,
        readOnly,
        maskAmounts,
        formatMoney,
        t,
        onConfirmUnchanged: () => handleConfirmUnchanged(row),
        onClearBalance: async () => {
          await commitBalanceEdit(row, "", row.version);
        },
        onOpenDetails: () => onSelectRow(row),
        onOpenAttachments: onOpenAttachments ? () => onOpenAttachments(row) : undefined,
        onOpenLogin: handleOpenLogin,
        onCloseAccount: () => handleCloseAccountFromMenu(row),
        onReopenAccount: () => handleReopenAccountFromMenu(row),
      }),
    [
      commitBalanceEdit,
      formatMoney,
      handleCloseAccountFromMenu,
      handleConfirmUnchanged,
      handleOpenLogin,
      handleReopenAccountFromMenu,
      maskAmounts,
      onOpenAttachments,
      onSelectRow,
      readOnly,
      t,
      today,
    ],
  );

  const handleRowContextMenu = useCallback(
    (e: ReactMouseEvent, row: AccountRowDto) => {
      openContextMenu(e, buildRegisterRowMenuEntries(row));
    },
    [buildRegisterRowMenuEntries, openContextMenu],
  );

  const handleOpenRowMenuAtButton = useCallback(
    (anchor: HTMLElement, row: AccountRowDto) => {
      openMenuAtElement(anchor, buildRegisterRowMenuEntries(row));
    },
    [buildRegisterRowMenuEntries, openMenuAtElement],
  );

  const handleUndo = useCallback(async () => {
    if (undoInFlightRef.current) {
      return;
    }
    const opEpoch = lockEpochRef.current;
    const startToastEpoch = getToastEpoch();
    undoInFlightRef.current = true;
    setUndoBusy(true);
    try {
      const res: UndoResponseDto = await client.undoLast();
      if (
        unmountedRef.current ||
        lockEpochRef.current !== opEpoch ||
        getToastEpoch() !== startToastEpoch
      ) {
        return;
      }
      if (res.status === "undone" && res.row) {
        if (undoCount === undefined) {
          setLocalUndoStack((prev) => (prev.length > 0 ? prev.slice(0, -1) : prev));
        }
        const msg = t("register-undo-success", { name: res.row.name });
        setBanner({ kind: "success", text: msg });
        pushToast({ kind: "success", text: msg, expectedEpoch: startToastEpoch });
        if (onUndoApplied) {
          onUndoApplied(res);
        } else {
          await onDataUpdated();
        }
      } else if (res.reason === "version_mismatch" && res.row) {
        if (undoCount === undefined) {
          setLocalUndoStack((prev) => (prev.length > 0 ? prev.slice(0, -1) : prev));
        }
        const msg = t("register-undo-mismatch", { name: res.row.name });
        setBanner({ kind: "warning", text: msg });
        pushToast({ kind: "warning", text: msg, expectedEpoch: startToastEpoch });
        if (onUndoApplied) {
          onUndoApplied(res);
        } else {
          await onDataUpdated();
        }
      } else {
        if (undoCount === undefined) {
          setLocalUndoStack([]);
        }
        setBanner({ kind: "warning", text: t("register-undo-empty") });
        if (onUndoApplied) {
          onUndoApplied(res);
        }
      }
    } catch (err) {
      if (
        !unmountedRef.current &&
        lockEpochRef.current === opEpoch &&
        !isStaleSessionError(err)
      ) {
        handleError(err);
      }
    } finally {
      if (lockEpochRef.current === opEpoch) {
        undoInFlightRef.current = false;
        if (!unmountedRef.current) {
          setUndoBusy(false);
        }
      }
    }
  }, [client, getToastEpoch, handleError, onDataUpdated, onUndoApplied, pushToast, t, undoCount]);

  const handleOpenLoginSync = useCallback(
    (url: string) => {
      void handleOpenLogin(url);
    },
    [handleOpenLogin],
  );

  const moveSelection = useCallback(
    (nextRow: number, nextCol: number) => {
      if (sortedRows.length === 0 || visibleColumns.length === 0) {
        return;
      }
      const clampedRow = Math.max(0, Math.min(sortedRows.length - 1, nextRow));
      const clampedCol = Math.max(0, Math.min(visibleColumns.length - 1, nextCol));
      const prevRow = activeCellRef.current.rowIndex;
      const prevCol = activeCellRef.current.colIndex;
      if (clampedRow === prevRow && clampedCol === prevCol) {
        return;
      }
      activeRowIdRef.current = sortedRows[clampedRow]?.id ?? null;
      if (clampedRow !== prevRow) {
        pendingScrollRef.current.row = clampedRow;
      }
      if (clampedCol !== prevCol) {
        pendingScrollRef.current.col = clampedCol;
      }
      activeCellRef.current = { rowIndex: clampedRow, colIndex: clampedCol };
      setActiveCell({ rowIndex: clampedRow, colIndex: clampedCol });
    },
    [sortedRows, visibleColumns.length],
  );

  const safeRowIndex =
    sortedRows.length > 0
      ? Math.max(0, Math.min(activeCell.rowIndex, sortedRows.length - 1))
      : 0;
  const safeColIndex =
    visibleColumns.length > 0
      ? Math.max(0, Math.min(activeCell.colIndex, visibleColumns.length - 1))
      : 0;

  const activeRow = sortedRows[safeRowIndex] ?? null;
  const activeCol = visibleColumns[safeColIndex] ?? null;
  const activeCellId =
    activeRow && activeCol ? cellElementId(activeRow.id, activeCol.id) : undefined;

  const getActiveCellCopyText = () => {
    if (!activeCol || !activeCellId || SECRET_COLUMN_BLOCKLIST.has(activeCol.id) ||
      (maskAmounts && (
        ["balance", "converted_balance", "credit_limit", "utilization", "pending_amount", "annual_fee"].includes(activeCol.id) ||
        activeCol.customDef?.col_type === "money"
      ))) {
      return null;
    }
    const cell = document.getElementById(activeCellId);
    if (!cell || !gridRef.current?.contains(cell)) {
      return null;
    }
    const text = sheetCellCopyText(cell);
    if (text === null) {
      return null;
    }
    const select = cell.querySelector("select");
    return select ? (select.selectedOptions[0]?.textContent ?? "") : text;
  };

  const handleGridCopy = (e: ClipboardEvent<HTMLDivElement>) => {
    if (editing || customEditing ||
      e.target !== e.currentTarget || window.getSelection()?.isCollapsed === false) {
      return;
    }
    e.preventDefault();
    const value = getActiveCellCopyText();
    if (value !== null) {
      e.clipboardData?.setData("text/plain", value);
    }
  };

  const handleGridKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (sortedRows.length === 0 || visibleColumns.length === 0) {
      return;
    }

    // Ignore events originating from child interactive controls (header sort buttons,
    // row inspect/attachment/login buttons, inputs, selects) so native Enter/Space/Tab
    // behavior works cleanly without bubbling into grid cell actions.
    if (
      e.target !== e.currentTarget &&
      e.target instanceof HTMLElement &&
      e.target.closest("button, input, select, textarea, a, [contenteditable='true']")
    ) {
      return;
    }

    const row = sortedRows[safeRowIndex];
    const col = visibleColumns[safeColIndex];
    if (!row || !col) {
      return;
    }

    // Undo shortcut when not actively typing in an input.
    if (
      !readOnly &&
      (e.ctrlKey || e.metaKey) &&
      !e.shiftKey &&
      e.key.toLowerCase() === "z" &&
      !editing &&
      !customEditing
    ) {
      e.preventDefault();
      void handleUndo();
      return;
    }

    // Open login URL shortcut: Ctrl+Shift+O / Cmd+Shift+O
    if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === "o") {
      if (row.login_url) {
        e.preventDefault();
        void handleOpenLogin(row.login_url);
      }
      return;
    }

    // If an input is currently open, let the input's own key handler run.
    if (editing || customEditing) {
      return;
    }

    if (e.target === e.currentTarget &&
      (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "c" &&
      window.getSelection()?.isCollapsed !== false) {
      e.preventDefault();
      const value = getActiveCellCopyText();
      if (value !== null) {
        void copyPlainText(value);
      }
      return;
    }

    switch (e.key) {
      case "ArrowDown":
        e.preventDefault();
        moveSelection(safeRowIndex + 1, safeColIndex);
        return;
      case "ArrowUp":
        e.preventDefault();
        moveSelection(safeRowIndex - 1, safeColIndex);
        return;
      case "ArrowRight":
        e.preventDefault();
        moveSelection(safeRowIndex, safeColIndex + 1);
        return;
      case "ArrowLeft":
        e.preventDefault();
        moveSelection(safeRowIndex, safeColIndex - 1);
        return;
      case "Home":
        e.preventDefault();
        if (e.ctrlKey || e.metaKey) {
          moveSelection(0, 0);
        } else {
          moveSelection(safeRowIndex, 0);
        }
        return;
      case "End":
        e.preventDefault();
        if (e.ctrlKey || e.metaKey) {
          moveSelection(sortedRows.length - 1, visibleColumns.length - 1);
        } else {
          moveSelection(safeRowIndex, visibleColumns.length - 1);
        }
        return;
      case "PageDown": {
        e.preventDefault();
        const nextRowIdx = Math.min(sortedRows.length - 1, safeRowIndex + 10);
        moveSelection(nextRowIdx, safeColIndex);
        rowVirtualizer.scrollToIndex(nextRowIdx, { align: "auto" });
        return;
      }
      case "PageUp": {
        e.preventDefault();
        const nextRowIdx = Math.max(0, safeRowIndex - 10);
        moveSelection(nextRowIdx, safeColIndex);
        rowVirtualizer.scrollToIndex(nextRowIdx, { align: "auto" });
        return;
      }
      case "F2": {
        if (readOnly) {
          return;
        }
        if (col.id === "balance") {
          e.preventDefault();
          rowVirtualizer.scrollToIndex(safeRowIndex, { align: "auto" });
          startBalanceEdit(row);
        } else if (col.customDef && col.customDef.col_type !== "boolean") {
          e.preventDefault();
          rowVirtualizer.scrollToIndex(safeRowIndex, { align: "auto" });
          startCustomEdit(row, col.customDef);
        }
        return;
      }
      case "Tab": {
        const atFirstCell = safeRowIndex === 0 && safeColIndex === 0;
        const atLastCell =
          safeRowIndex === sortedRows.length - 1 &&
          safeColIndex === visibleColumns.length - 1;
        // WCAG 2.1.2: NEVER trap focus at grid boundaries; allow Tab/Shift+Tab to exit cleanly.
        if ((!e.shiftKey && atLastCell) || (e.shiftKey && atFirstCell)) {
          return;
        }
        e.preventDefault();
        const delta = e.shiftKey ? -1 : 1;
        let nextCol = safeColIndex + delta;
        let nextRow = safeRowIndex;
        if (nextCol >= visibleColumns.length) {
          nextCol = 0;
          nextRow = Math.min(sortedRows.length - 1, nextRow + 1);
        } else if (nextCol < 0) {
          nextCol = visibleColumns.length - 1;
          nextRow = Math.max(0, nextRow - 1);
        }
        moveSelection(nextRow, nextCol);
        return;
      }
      case "Enter": {
        e.preventDefault();
        if (col.id === "balance") {
          rowVirtualizer.scrollToIndex(safeRowIndex, { align: "auto" });
          startBalanceEdit(row);
        } else if (col.customDef && col.customDef.col_type !== "boolean") {
          rowVirtualizer.scrollToIndex(safeRowIndex, { align: "auto" });
          startCustomEdit(row, col.customDef);
        } else if (col.id === "login" && row.login_url) {
          void handleOpenLogin(row.login_url);
        } else if (col.id === "name") {
          onSelectRow(row);
        }
        return;
      }
      default: {
        // Printable key starts inline edit (spreadsheet interaction).
        if (!e.ctrlKey && !e.metaKey && !e.altKey && e.key.length === 1) {
          if (col.id === "balance") {
            e.preventDefault();
            rowVirtualizer.scrollToIndex(safeRowIndex, { align: "auto" });
            startBalanceEdit(row, e.key);
          } else if (col.customDef && col.customDef.col_type !== "boolean") {
            e.preventDefault();
            rowVirtualizer.scrollToIndex(safeRowIndex, { align: "auto" });
            startCustomEdit(row, col.customDef, e.key);
          } else if (/^[0-9\-.$฿€£¥]$/.test(e.key)) {
            const balColIdx = visibleColumns.findIndex((c) => c.id === "balance");
            if (balColIdx >= 0) {
              e.preventDefault();
              moveSelection(safeRowIndex, balColIdx);
              startBalanceEdit(row, e.key);
            }
          }
        }
      }
    }
  };

  // Row-level stable callbacks for React.memo RegisterGridRow (zero re-renders on unrelated rows).
  const handleCellClick = useCallback(
    (row: AccountRowDto, rowIndex: number, colIndex: number) => {
      activeRowIdRef.current = row.id;
      if (colIndex !== activeCellRef.current.colIndex) {
        pendingScrollRef.current.col = colIndex;
      }
      activeCellRef.current = { rowIndex, colIndex };
      setActiveCell({ rowIndex, colIndex });
      gridRef.current?.focus({ preventScroll: true });
    },
    [],
  );

  const handleCellDoubleClick = useCallback(
    (row: AccountRowDto, col: ColumnDef) => {
      if (col.id === "balance") {
        startBalanceEdit(row);
      } else if (col.customDef && col.customDef.col_type !== "boolean") {
        startCustomEdit(row, col.customDef);
      } else if (col.id === "name") {
        onSelectRow(row);
      }
    },
    [onSelectRow, startBalanceEdit, startCustomEdit],
  );

  const handleBalanceEditorChange = useCallback((value: string) => {
    setEditing((prev) => (prev ? { ...prev, value, invalid: false, maskedBlank: false } : null));
  }, []);

  const applyBalancePaste = useCallback(
    (pasted: string, row: AccountRowDto, baseVersion: number) => {
      const sanitized = trySanitizeMoneyInput(pasted, locale);
      const scale = row.currency_scale ?? defaultCurrencyScale(row.currency);
      const expression = !sanitized.ok && sanitized.reason !== "multi_cell"
        ? parseBalanceExpressionToMinor(pasted, scale, locale)
        : null;
      if (sanitized.ok || expression?.ok || pasted === "") {
        const value = sanitized.ok ? sanitized.value : pasted.trim();
        setEditing((prev) => (prev ? { ...prev, value, invalid: false } : null));
        setBanner(null);
        return;
      }

      const preserved = formatInvalidPasteForInput(pasted);
      setInvalidDraft(balanceDraftKey(row.id), { value: preserved, baseVersion });
      setEditing((prev) => (prev ? { ...prev, value: preserved, invalid: true } : null));
      setBanner({
        kind: "error",
        text: t(sanitized.reason === "multi_cell"
          ? "register-invalid-money-multicell"
          : "register-invalid-money"),
      });
    },
    [locale, setInvalidDraft, t],
  );

  const handleEditorPaste = useCallback(
    (e: ClipboardEvent<HTMLInputElement>) => {
      const pasted = e.clipboardData?.getData("text/plain") || e.clipboardData?.getData("text");
      const current = editingRef.current;
      const row = current && sortedRows.find((candidate) => candidate.id === current.rowId);
      if (pasted && current && row) {
        e.preventDefault();
        applyBalancePaste(pasted, row, current.baseVersion);
      }
    },
    [applyBalancePaste, sortedRows],
  );

  const handleBalanceEditorBlur = useCallback(
    (row: AccountRowDto) => {
      if (cancelBlurRef.current) {
        cancelBlurRef.current = false;
        return;
      }
      const current = editingRef.current;
      if (current && current.rowId === row.id) {
        if (current.maskedBlank && current.value.trim() === "") {
          setEditing(null);
          return;
        }
        void commitBalanceEdit(row, current.value, current.baseVersion, {
          closeOnInvalid: true,
          restoreGridFocus: false,
          baseRow: current.baseRow,
        });
      }
    },
    [commitBalanceEdit],
  );

  const settleCommitFocus = useCallback(
    (
      ok: boolean,
      editedRowId: number,
      colIndex: number,
      direction: -1 | 0 | 1,
      opEpoch: number,
      targetId: number | null,
    ) => {
      if (!ok || unmountedRef.current || lockEpochRef.current !== opEpoch) {
        return;
      }
      if (direction === 0 || targetId === null) {
        gridRef.current?.focus();
        return;
      }
      activeRowIdRef.current = targetId;
      const latest = sortedRowsRef.current;
      let nextIndex = latest.findIndex((candidate) => candidate.id === targetId);
      if (nextIndex < 0) {
        nextIndex = latest.findIndex((candidate) => candidate.id === editedRowId);
      }
      if (nextIndex >= 0) {
        moveSelection(nextIndex, colIndex);
        activeRowIdRef.current = targetId;
        rowVirtualizer.scrollToIndex(nextIndex, { align: "auto" });
      }
      gridRef.current?.focus();
    },
    [moveSelection, rowVirtualizer],
  );

  const handleBalanceEditorKeyDown = useCallback(
    (
      e: KeyboardEvent<HTMLInputElement>,
      row: AccountRowDto,
      rowIndex: number,
      colIndex: number,
    ) => {
      e.stopPropagation();
      const current = editingRef.current;
      if (!current) {
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        cancelBlurRef.current = true;
        clearInvalidDraft(balanceDraftKey(row.id));
        setEditing(null);
        setBanner(null);
        gridRef.current?.focus();
      } else if (e.key === "Enter") {
        e.preventDefault();
        cancelBlurRef.current = true;
        const direction: -1 | 0 | 1 = !enterAdvancesRow ? 0 : e.shiftKey ? -1 : 1;
        const opEpoch = lockEpochRef.current;
        const rowsNow = sortedRowsRef.current;
        const fromIdx = rowsNow.findIndex((candidate) => candidate.id === row.id);
        const baseIdx = fromIdx >= 0 ? fromIdx : rowIndex;
        const targetIdx =
          rowsNow.length === 0 ? 0 : Math.max(0, Math.min(rowsNow.length - 1, baseIdx + direction));
        const targetId = direction === 0 ? null : (rowsNow[targetIdx]?.id ?? null);
        if (current.maskedBlank && current.value.trim() === "") {
          setEditing(null);
          settleCommitFocus(true, row.id, colIndex, direction, opEpoch, targetId);
          cancelBlurRef.current = false;
          return;
        }
        void commitBalanceEdit(row, current.value, current.baseVersion, {
          closeOnInvalid: false,
          restoreGridFocus: true,
          baseRow: current.baseRow,
        })
          .then((ok) => {
            settleCommitFocus(ok, row.id, colIndex, direction, opEpoch, targetId);
          })
          .finally(() => {
            cancelBlurRef.current = false;
          });
      } else if (e.key === "Tab") {
        e.preventDefault();
        cancelBlurRef.current = true;
        const delta = e.shiftKey ? -1 : 1;
        if (current.maskedBlank && current.value.trim() === "") {
          setEditing(null);
          cancelBlurRef.current = false;
          moveSelection(rowIndex, colIndex + delta);
          gridRef.current?.focus();
          return;
        }
        void commitBalanceEdit(row, current.value, current.baseVersion, {
          closeOnInvalid: true,
          restoreGridFocus: true,
          baseRow: current.baseRow,
        }).then((ok) => {
          cancelBlurRef.current = false;
          if (ok) {
            moveSelection(rowIndex, colIndex + delta);
            gridRef.current?.focus();
          }
        });
      }
    },
    [clearInvalidDraft, commitBalanceEdit, enterAdvancesRow, settleCommitFocus],
  );

  const handleCustomBoolChange = useCallback(
    (row: AccountRowDto, def: CustomColumnDefDto, value: string) => {
      void commitCustomEdit(row, def, value, row.version);
    },
    [commitCustomEdit],
  );

  const handleCustomEditorChange = useCallback((value: string) => {
    setCustomEditing((prev) => (prev ? { ...prev, value, invalid: false, maskedBlank: false } : null));
  }, []);

  const applyCustomMoneyPaste = useCallback(
    (pasted: string, row: AccountRowDto, def: CustomColumnDefDto, baseVersion: number) => {
      const res = trySanitizeMoneyInput(pasted, locale);
      const exprRes = !res.ok && pasted.trim()
        ? parseBalanceExpressionToMinor(pasted, reportingScale, locale)
        : null;
      if (res.ok || exprRes?.ok || pasted === "") {
        const value = res.ok ? res.value : exprRes?.ok ? pasted.trim() : "";
        setCustomEditing((prev) => (prev ? { ...prev, value, invalid: false } : null));
        setBanner(null);
        return;
      }
      const preserved = formatInvalidPasteForInput(pasted);
      setInvalidDraft(customDraftKey(def.id, row.id), { value: preserved, baseVersion });
      setCustomEditing((prev) => (prev ? { ...prev, value: preserved, invalid: true } : null));
      setBanner({
        kind: "error",
        text: res.reason === "multi_cell"
          ? t("register-invalid-money-multicell")
          : t("ccol-value-invalid", { column: def.name }),
      });
    },
    [locale, reportingScale, setInvalidDraft, t],
  );

  const handleCustomEditorPaste = useCallback(
    (e: ClipboardEvent<HTMLInputElement>, row: AccountRowDto, def: CustomColumnDefDto) => {
      if (def.col_type !== "money") return;
      const pasted = e.clipboardData?.getData("text/plain") || e.clipboardData?.getData("text");
      const current = customEditingRef.current;
      if (pasted && current) {
        e.preventDefault();
        applyCustomMoneyPaste(pasted, row, def, current.baseVersion);
      }
    },
    [applyCustomMoneyPaste],
  );

  const handleGridPaste = (e: ClipboardEvent<HTMLDivElement>) => {
    if (readOnly || editing || customEditing ||
      e.target !== e.currentTarget || !e.clipboardData || !activeRow || !activeCol) {
      return;
    }
    const pasted = e.clipboardData.getData("text/plain");
    if (activeCol.id === "balance") {
      e.preventDefault();
      startBalanceEdit(activeRow, "");
      applyBalancePaste(pasted, activeRow, activeRow.version);
    } else if (activeCol.customDef && activeCol.customDef.col_type !== "boolean") {
      e.preventDefault();
      startCustomEdit(activeRow, activeCol.customDef, pasted);
      if (activeCol.customDef.col_type === "money") {
        applyCustomMoneyPaste(pasted, activeRow, activeCol.customDef, activeRow.version);
      }
    }
  };

  const handleCustomEditorBlur = useCallback(
    (row: AccountRowDto, def: CustomColumnDefDto) => {
      if (cancelCustomBlurRef.current) {
        cancelCustomBlurRef.current = false;
        return;
      }
      const current = customEditingRef.current;
      if (current && current.rowId === row.id && current.defId === def.id) {
        if (current.maskedBlank && current.value.trim() === "") {
          setCustomEditing(null);
          return;
        }
        void commitCustomEdit(row, def, current.value, current.baseVersion, {
          closeOnInvalid: true,
          restoreGridFocus: false,
        });
      }
    },
    [commitCustomEdit],
  );

  const handleCustomEditorKeyDown = useCallback(
    (
      e: KeyboardEvent<HTMLInputElement>,
      row: AccountRowDto,
      def: CustomColumnDefDto,
      rowIndex: number,
      colIndex: number,
    ) => {
      e.stopPropagation();
      const current = customEditingRef.current;
      if (!current) {
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        cancelCustomBlurRef.current = true;
        clearInvalidDraft(customDraftKey(def.id, row.id));
        setCustomEditing(null);
        setBanner(null);
        gridRef.current?.focus();
      } else if (e.key === "Enter") {
        e.preventDefault();
        cancelCustomBlurRef.current = true;
        const direction: -1 | 0 | 1 = !enterAdvancesRow ? 0 : e.shiftKey ? -1 : 1;
        const opEpoch = lockEpochRef.current;
        const rowsNow = sortedRowsRef.current;
        const fromIdx = rowsNow.findIndex((candidate) => candidate.id === row.id);
        const baseIdx = fromIdx >= 0 ? fromIdx : rowIndex;
        const targetIdx =
          rowsNow.length === 0 ? 0 : Math.max(0, Math.min(rowsNow.length - 1, baseIdx + direction));
        const targetId = direction === 0 ? null : (rowsNow[targetIdx]?.id ?? null);
        if (current.maskedBlank && current.value.trim() === "") {
          setCustomEditing(null);
          settleCommitFocus(true, row.id, colIndex, direction, opEpoch, targetId);
          cancelCustomBlurRef.current = false;
          return;
        }
        void commitCustomEdit(row, def, current.value, current.baseVersion, {
          closeOnInvalid: false,
          restoreGridFocus: true,
        })
          .then((ok) => {
            settleCommitFocus(ok, row.id, colIndex, direction, opEpoch, targetId);
          })
          .finally(() => {
            cancelCustomBlurRef.current = false;
          });
      } else if (e.key === "Tab") {
        e.preventDefault();
        cancelCustomBlurRef.current = true;
        const delta = e.shiftKey ? -1 : 1;
        if (current.maskedBlank && current.value.trim() === "") {
          setCustomEditing(null);
          cancelCustomBlurRef.current = false;
          moveSelection(rowIndex, colIndex + delta);
          gridRef.current?.focus();
          return;
        }
        void commitCustomEdit(row, def, current.value, current.baseVersion, {
          closeOnInvalid: true,
          restoreGridFocus: true,
        }).then((ok) => {
          cancelCustomBlurRef.current = false;
          if (ok) {
            moveSelection(rowIndex, colIndex + delta);
            gridRef.current?.focus();
          }
        });
      }
    },
    [clearInvalidDraft, commitCustomEdit, enterAdvancesRow, moveSelection, settleCommitFocus],
  );

  const handleFilterValueChange = (nextValue: string) => {
    setFilterValueInput(nextValue);
    if (filterDebounceTimerRef.current !== null) {
      window.clearTimeout(filterDebounceTimerRef.current);
    }
    filterDebounceTimerRef.current = window.setTimeout(() => {
      filterDebounceTimerRef.current = null;
      lastPropFilterValueRef.current = nextValue;
      onFilterChange({
        ...filterRef.current,
        filter_value: nextValue,
      });
    }, 180);
  };

  const handleResetAllFilters = useCallback(() => {
    if (filterDebounceTimerRef.current !== null) {
      window.clearTimeout(filterDebounceTimerRef.current);
      filterDebounceTimerRef.current = null;
    }
    setQuickSearch("");
    setFilterValueInput("");
    lastPropFilterValueRef.current = "";
    setCustomFilter(null);
    if (registerTab !== "all") {
      onRegisterTabChange("all");
    }
    if (effectiveStatusFilter !== "open") {
      setLocalStatusFilter("open");
      onStatusFilterChange?.("open");
    }
    const needsFilterUpdate =
      filter.person_id != null ||
      filter.filter_field != null ||
      (filter.filter_value != null && filter.filter_value !== "") ||
      filter.include_closed ||
      filter.include_entities === false ||
      (filter.kinds && filter.kinds.length > 0);
    if (needsFilterUpdate) {
      onFilterChange({
        ...filter,
        person_id: null,
        filter_field: null,
        filter_value: null,
        kinds: null,
        include_closed: false,
        include_entities: true,
      });
    }
  }, [
    effectiveStatusFilter,
    filter,
    onFilterChange,
    onRegisterTabChange,
    onStatusFilterChange,
    registerTab,
  ]);

  const activeFilterChips = useMemo(() => {
    const chips: Array<{ id: string; label: string; onRemove: () => void }> = [];
    if (hasActiveQuickSearch) {
      chips.push({
        id: "search",
        label: t("register-filter-chip-search", { query: trimmedQuickSearch }),
        onRemove: () => setQuickSearch(""),
      });
    }
    if (filter.person_id != null) {
      chips.push({
        id: "owner",
        label: t("register-filter-chip-owner", {
          name: activePerson?.preferred_name ?? String(filter.person_id),
        }),
        onRemove: () => onFilterChange({ ...filter, person_id: null }),
      });
    }
    if (registerTab !== "all") {
      const tabDef = REGISTER_KIND_GROUPS.find((tab) => tab.id === registerTab);
      const tabLabel = tabDef ? t(tabDef.labelKey) : registerTab;
      chips.push({
        id: "tab",
        label: t("register-filter-chip-tab", { tab: tabLabel }),
        onRemove: () => onRegisterTabChange("all"),
      });
    }
    if (effectiveStatusFilter !== "open") {
      const statusLabel =
        effectiveStatusFilter === "closed"
          ? t("status-filter-closed")
          : t("status-filter-all");
      chips.push({
        id: "status",
        label: t("register-filter-chip-status", { status: statusLabel }),
        onRemove: () => handleStatusFilterChange("open"),
      });
    }
    if (hasActiveColumnFilter && filter.filter_field && filter.filter_value) {
      chips.push({
        id: "column",
        label: t("register-filter-chip-column", {
          field: localizeFieldName(filter.filter_field, t, "register"),
          value: filter.filter_value.trim(),
        }),
        onRemove: () => {
          if (filterDebounceTimerRef.current !== null) {
            window.clearTimeout(filterDebounceTimerRef.current);
            filterDebounceTimerRef.current = null;
          }
          setFilterValueInput("");
          lastPropFilterValueRef.current = "";
          onFilterChange({
            ...filter,
            filter_field: null,
            filter_value: null,
          });
        },
      });
    }
    if (hasActiveCustomFilter && activeCustomFilterDef && customFilter) {
      chips.push({
        id: "custom-column",
        label: t("register-filter-chip-column", {
          field: activeCustomFilterDef.name,
          value: customFilter.query.trim(),
        }),
        onRemove: () => setCustomFilter(null),
      });
    }
    if (filter.include_entities === false) {
      chips.push({
        id: "entities",
        label: t("register-filter-chip-entities-hidden"),
        onRemove: () => onFilterChange({ ...filter, include_entities: true }),
      });
    }
    return chips;
  }, [
    activeCustomFilterDef,
    activePerson,
    customFilter,
    effectiveStatusFilter,
    filter,
    handleStatusFilterChange,
    hasActiveColumnFilter,
    hasActiveCustomFilter,
    hasActiveQuickSearch,
    onFilterChange,
    onRegisterTabChange,
    registerTab,
    t,
    trimmedQuickSearch,
  ]);

  const isCopyTsvDisabled = maskAmounts || sortedRows.length === 0;
  const copyTsvTooltip = maskAmounts
    ? t("sheet-copy-tsv-disabled-masked")
    : t("sheet-copy-tsv");

  const handleCopyTsv = useCallback(async () => {
    if (maskAmounts || sortedRows.length === 0) {
      return;
    }
    const exportColumns = visibleColumns.filter((col) => !SECRET_COLUMN_BLOCKLIST.has(col.id));
    const headers = exportColumns.map((col) =>
      col.labelKey ? t(col.labelKey) : (col.customLabel ?? col.id),
    );
    const dash = t("balance-unknown-dash");

    const rows = sortedRows.map((row) => {
      const scale = row.currency_scale ?? defaultCurrencyScale(row.currency);
      const rowCustom = customValuesByRow.get(row.id);

      return exportColumns.map((col): string => {
        if (col.customDef) {
          const def = col.customDef;
          const rawVal = rowCustom?.get(def.id) ?? null;
          if (rawVal == null) {
            return def.col_type === "boolean" ? t("ccol-bool-unset") : dash;
          }
          if (def.col_type === "boolean") {
            return rawVal === "true" ? t("ccol-bool-true") : t("ccol-bool-false");
          }
          if (def.col_type === "money") {
            return formatMoney(rawVal, reportingCurrency, reportingScale);
          }
          if (def.col_type === "date") {
            return formatDate(rawVal);
          }
          return rawVal;
        }

        switch (col.id) {
          case "name":
            return row.name;
          case "owners":
            return row.owner_names.join(", ");
          case "balance":
            return formatMoney(row.balance_minor, row.currency, scale);
          case "staleness": {
            const code = normalizeStaleness(row.staleness);
            return code === "fresh"
              ? t("staleness-fresh")
              : code === "aging"
                ? t("staleness-aging")
                : code === "stale"
                  ? t("staleness-stale")
                  : t("staleness-unknown");
          }
          case "last_checked":
            return row.last_checked ? formatDate(row.last_checked) : t("sheet-never");
          case "kind":
            return localizeKind(row.kind, t);
          case "bucket":
            return localizeBucket(row.bucket, t);
          case "credit_limit":
            return formatMoney(row.credit_limit_minor, row.currency, scale);
          case "utilization": {
            const utilization =
              row.utilization ??
              computeUtilizationDecimalString(row.balance_minor, row.credit_limit_minor, 3);
            return formatPercent(utilization);
          }
          case "pending_amount":
            return formatMoney(row.pending_amount_minor, row.currency, scale);
          case "annual_fee":
            return formatMoney(row.annual_fee_minor, row.currency, scale);
          case "due_day":
            return row.due_day != null ? String(row.due_day) : dash;
          case "statement_close_day":
            return row.statement_close_day != null ? String(row.statement_close_day) : dash;
          case "last4":
            return row.last4 ?? dash;
          case "login":
            return row.login_username || row.login_url || dash;
          case "notes":
            return row.notes ?? "";
          default:
            return "";
        }
      });
    });

    const tsv = serializeTableToTsv(headers, rows);
    const ok = await copyPlainText(tsv);
    if (ok) {
      pushToast({
        kind: "success",
        text: t("sheet-copy-tsv-success", { count: sortedRows.length }),
      });
    }
  }, [
    customValuesByRow,
    formatDate,
    formatMoney,
    formatPercent,
    maskAmounts,
    pushToast,
    reportingCurrency,
    reportingScale,
    sortedRows,
    t,
    visibleColumns,
  ]);

  const balanceExprPreview = useMemo(() => {
    if (maskAmounts || !editing) {
      return null;
    }
    const row = sortedRows.find((candidate) => candidate.id === editing.rowId);
    if (!row) {
      return null;
    }
    const scale = row.currency_scale ?? defaultCurrencyScale(row.currency);
    const parsed = parseBalanceExpressionToMinor(editing.value, scale, locale);
    if (!parsed.ok || !parsed.isExpression) {
      return null;
    }
    return t("balance-expression-preview", {
      value: formatMoney(parsed.minor.toString(), row.currency, scale),
    });
  }, [editing, formatMoney, locale, maskAmounts, sortedRows, t]);

  const effectiveUndoCount = undoCount ?? localUndoStack.length;
  const effectiveUndoTopLabel =
    undoCount !== undefined
      ? (undoTopLabel ?? null)
      : localUndoStack.length > 0
        ? (localUndoStack[localUndoStack.length - 1] ?? null)
        : null;
  const isUndoDisabled = readOnly || undoBusy;
  const undoTooltip =
    effectiveUndoTopLabel
      ? t("register-undo-tooltip", { label: effectiveUndoTopLabel })
      : t("register-undo-tooltip-generic");

  return (
    <section
      className="screen-shell screen-shell--fixed"
      data-testid="register-screen"
    >
      <ScreenHeader
        collapsible
        title={t("nav-register")}
        compactSummary={
          <>
            <span className="tag-badge">
              {t(REGISTER_KIND_GROUPS.find(({ id }) => id === registerTab)?.labelKey ?? "register-title")}
            </span>
            <span className="tag-badge">
              {activePeople.find((person) => person.id === filter.person_id)?.preferred_name ??
                t("register-person-all")}
            </span>
            <span className="tag-badge">{t("register-row-count", { count: sortedRows.length })}</span>
          </>
        }
        actions={
          onChangeViewMode ? (
            <ViewModeToggle
              mode={viewMode}
              onChange={onChangeViewMode}
              testId="register-view-mode"
            />
          ) : undefined
        }
      />

      <div className="register-toolbar">
        <div className="register-toolbar-row">
          <div className="register-quick-search-wrap">
            <input
              ref={quickSearchInputRef}
              type="search"
              className={`register-quick-search-input${quickSearch.length > 0 ? " register-quick-search-input--has-clear" : ""}`}
              aria-label={t("register-quick-search-placeholder")}
              placeholder={t("register-quick-search-placeholder")}
              data-testid="register-quick-search"
              data-screen-filter-input="true"
              value={quickSearch}
              onChange={(e) => setQuickSearch(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Escape" && quickSearch.length > 0) {
                  e.preventDefault();
                  setQuickSearch("");
                }
              }}
            />
            {quickSearch.length > 0 && (
              <button
                type="button"
                className="register-quick-search-clear"
                data-testid="register-quick-search-clear"
                aria-label={t("register-filter-remove-chip", {
                  label: t("register-filter-chip-search", {
                    query: trimmedQuickSearch || quickSearch,
                  }),
                })}
                onClick={() => {
                  setQuickSearch("");
                  quickSearchInputRef.current?.focus();
                }}
              >
                ×
              </button>
            )}
          </div>

          <CollapsibleHeaderSection>
            {!globalPersonFilter?.hideLocalPersonFilter && (
              <PersonFilterBar
                people={activePeople}
                selectedPersonId={personId}
                allLabel={t("register-person-all")}
                ariaLabel={t("nav-people")}
                toggleOffOnReselect={true}
                chipDataAttr="person"
                onSelectPerson={(personId) => onFilterChange({ ...filter, person_id: personId })}
              />
            )}

            <StatusFilterBar
              value={effectiveStatusFilter}
              onChange={handleStatusFilterChange}
              counts={statusCounts}
              testId="register-status-filter"
            />

            {onToggleShowZeroBalances && !showZeroBalances && hiddenZeroCount > 0 && (
              <HideZeroToggleChip
                showZeroBalances={showZeroBalances}
                onToggle={onToggleShowZeroBalances}
                hiddenZeroCount={hiddenZeroCount}
                testId="register-toolbar-hide-zero-chip"
              />
            )}

            {people.some((person) => person.kind === "entity") && (
              <label className="checkbox-field checkbox-field--center">
                <input
                  type="checkbox"
                  checked={filter.include_entities !== false}
                  onChange={(e) => onFilterChange({ ...filter, include_entities: e.target.checked })}
                />
                <span>{t("register-include-entities")}</span>
              </label>
            )}
          </CollapsibleHeaderSection>
          {effectiveUndoCount > 0 && (
            <button
              type="button"
              className="btn-sm register-undo-btn"
              data-testid="register-undo-btn"
              disabled={isUndoDisabled}
              title={undoTooltip}
              aria-label={`${t("register-undo-btn")} (${effectiveUndoCount})`}
              onClick={() => void handleUndo()}
            >
              <span>{t("register-undo-btn")}</span>
              <span
                className="register-undo-count"
                data-testid="register-undo-count"
                aria-hidden="true"
              >
                {effectiveUndoCount}
              </span>
            </button>
          )}
          <div className="register-tools" ref={toolsRef}>
            <button
              ref={toolsButtonRef}
              type="button"
              className="btn-sm"
              aria-expanded={showTools}
              aria-controls={showTools ? toolsId : undefined}
              onClick={() => {
                setShowColumnMenu(false);
                setShowTools((open) => !open);
              }}
            >
              {t("register-table-tools")} <span aria-hidden="true">⌄</span>
            </button>
            {showTools && (
              <div id={toolsId} className="register-tools-popover">
                {onToggleShowZeroBalances && (
                  <HideZeroToggleChip
                    showZeroBalances={showZeroBalances}
                    onToggle={onToggleShowZeroBalances}
                    hiddenZeroCount={hiddenZeroCount}
                    testId="register-hide-zero-chip"
                  />
                )}
                {activeRow && (
                  <button
                    type="button"
                    className="btn-sm"
                    disabled={readOnly}
                    aria-label={t("register-confirm-unchanged-row", { name: activeRow.name })}
                    onClick={() => {
                      const row = activeRow;
                      setShowTools(false);
                      toolsButtonRef.current?.focus();
                      void handleConfirmUnchanged(row);
                    }}
                  >
                    {t("review-confirm-unchanged")}
                  </button>
                )}
                <button
                  type="button"
                  className="btn-sm"
                  data-testid="register-copy-tsv-btn"
                  disabled={isCopyTsvDisabled}
                  title={copyTsvTooltip}
                  aria-label={copyTsvTooltip}
                  onClick={() => void handleCopyTsv()}
                >
                  {t("sheet-copy-tsv")}
                </button>
                <button
                  type="button"
                  className="btn-sm"
                  onClick={() => {
                    setShowTools(false);
                    setShowColumnMenu(true);
                  }}
                >
                  {t("register-columns-button")}
                </button>
                {onOpenCustomColumns && (
                  <button
                    type="button"
                    className="btn-sm"
                    disabled={readOnly}
                    data-testid="register-custom-columns-btn"
                    onClick={() => {
                      toolsButtonRef.current?.focus();
                      setShowTools(false);
                      onOpenCustomColumns();
                    }}
                  >
                    {t("ccol-open-button")}
                  </button>
                )}
                <select
                  aria-label={t("register-filter-field")}
                  value={
                    activeCustomFilterDef
                      ? customColumnId(activeCustomFilterDef.id)
                      : (filter.filter_field ?? "")
                  }
                  onChange={(e) => {
                    const selected = e.target.value;
                    if (filterDebounceTimerRef.current !== null) {
                      window.clearTimeout(filterDebounceTimerRef.current);
                      filterDebounceTimerRef.current = null;
                    }
                    const customId = parseCustomColumnId(selected);
                    if (customId !== null) {
                      setCustomFilter({ defId: customId, query: "" });
                      setFilterValueInput("");
                      lastPropFilterValueRef.current = "";
                      if (filter.filter_field || filter.filter_value) {
                        onFilterChange({ ...filter, filter_field: null, filter_value: null });
                      }
                    } else {
                      setCustomFilter(null);
                      onFilterChange({
                        ...filter,
                        filter_field: selected || null,
                      });
                    }
                  }}
                >
                  <option value="">{t("register-filter-none")}</option>
                  {safeFilterableFields.map((field) => (
                    <option key={field} value={field}>
                      {localizeFieldName(field, t, "register")}
                    </option>
                  ))}
                  {accountCustomDefs.map((def) => (
                    <option key={customColumnId(def.id)} value={customColumnId(def.id)}>
                      {t("ccol-filter-prefix", { name: def.name })}
                    </option>
                  ))}
                </select>

                {activeCustomFilterDef && customFilter ? (
                  <input
                    type="text"
                    aria-label={t("register-filter-value")}
                    placeholder={t("register-filter-value-placeholder")}
                    value={customFilter.query}
                    onChange={(e) =>
                      setCustomFilter({ defId: activeCustomFilterDef.id, query: e.target.value })
                    }
                    onKeyDown={(e) => {
                      if (e.key === "Escape" && customFilter.query.length > 0) {
                        e.preventDefault();
                        e.stopPropagation();
                        if (filterDebounceTimerRef.current !== null) {
                          window.clearTimeout(filterDebounceTimerRef.current);
                          filterDebounceTimerRef.current = null;
                        }
                        setCustomFilter({ defId: activeCustomFilterDef.id, query: "" });
                      }
                    }}
                  />
                ) : filter.filter_field ? (
                  <input
                    type="text"
                    aria-label={t("register-filter-value")}
                    placeholder={t("register-filter-value-placeholder")}
                    value={filterValueInput}
                    onChange={(e) => handleFilterValueChange(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Escape" && filterValueInput.length > 0) {
                        e.preventDefault();
                        e.stopPropagation();
                        if (filterDebounceTimerRef.current !== null) {
                          window.clearTimeout(filterDebounceTimerRef.current);
                          filterDebounceTimerRef.current = null;
                        }
                        setFilterValueInput("");
                        lastPropFilterValueRef.current = "";
                        onFilterChange({
                          ...filterRef.current,
                          filter_value: null,
                        });
                      }
                    }}
                  />
                ) : null}
              </div>
            )}
          </div>
        </div>

        <CollapsibleHeaderSection>
          <div className="register-toolbar-row">
            <TabBar
              variant="chip"
              ariaLabel={t("register-kind-filter-aria")}
              activeTab={registerTab}
              tabs={REGISTER_KIND_GROUPS
                .filter(({ id }) => id === "all" || id === registerTab || kindCounts[id] > 0)
                .map(({ id, labelKey }) => ({
                  id,
                  label: t(labelKey),
                  count: kindCounts[id],
                  testId: `register-kind-filter-${id}`,
                }))}
              onSelect={onRegisterTabChange}
            />
          </div>
        </CollapsibleHeaderSection>

        {activeFilterChips.length > 0 && (
          <div
            className="register-active-filters"
            data-testid="register-active-filters"
            role="region"
            aria-label={t("register-active-filters-reset")}
          >
            <div className="register-active-filters-chips">
              {activeFilterChips.map((chip) => (
                <span
                  key={chip.id}
                  className="filter-chip-removable"
                  data-testid={`register-filter-chip-${chip.id}`}
                >
                  <span className="filter-chip-removable-label">{chip.label}</span>
                  <button
                    type="button"
                    className="filter-chip-removable-btn"
                    data-testid={`register-filter-chip-remove-${chip.id}`}
                    aria-label={t("register-filter-remove-chip", { label: chip.label })}
                    onClick={chip.onRemove}
                  >
                    ×
                  </button>
                </span>
              ))}
            </div>
            <div className="register-active-filters-meta">
              <span
                className="register-active-filters-count"
                data-testid="register-active-filters-count"
              >
                {t("sheet-rows-filtered-count", {
                  shown: sortedRows.length,
                  total: view.rows.length,
                })}
              </span>
              <button
                type="button"
                className="btn-sm btn-subtle"
                data-testid="register-reset-filters-btn"
                onClick={handleResetAllFilters}
              >
                {t("register-filter-clear")}
              </button>
            </div>
          </div>
        )}
      </div>

      {showColumnMenu && (
        <ColumnLayoutPanel
          layout={layout}
          columnById={columnById}
          onReset={handleResetLayout}
          onClose={handleCloseColumnMenu}
          onToggleVisibility={toggleColumnVisibility}
          onResize={resizeColumn}
          onMove={moveColumn}
          onApplyPreset={handleApplyPreset}
        />
      )}

      <StatusBanner
        banner={banner}
        onDismiss={() => setBanner(null)}
        manualRefreshVersion={manualRefreshVersion}
        testId="register-banner"
      />

      <div
        ref={gridRef}
        className={
          viewMode === "spreadsheet"
            ? "grid-shell grid-shell--spreadsheet"
            : "grid-shell grid-shell--boxes"
        }
        role="grid"
        aria-label={t("register-title")}
        aria-rowcount={sortedRows.length + 1}
        aria-colcount={visibleColumns.length}
        aria-activedescendant={activeCellId}
        tabIndex={0}
        onKeyDown={handleGridKeyDown}
        onCopy={handleGridCopy}
        onPaste={handleGridPaste}
        data-testid="register-grid"
        data-view-mode={viewMode}
        data-scrolled-x={scrolledX ? "true" : "false"}
        data-scrolled-y={scrolledY ? "true" : "false"}
      >
        <div ref={scrollRef} className="grid-scroll">
          <div className="grid-canvas" style={{ width: `${totalWidth}px` }}>
            {/* Header row */}
            <div ref={headerRef} className="grid-header" role="row" aria-rowindex={1}>
              {visibleColumns.map((col, colIndex) => {
                const width = effectiveWidths[col.id] ?? col.defaultWidth;
                const colLabel = col.labelKey ? t(col.labelKey) : (col.customLabel ?? col.id);
                const isSorted = activeCustomSortDef
                  ? col.id === customColumnId(activeCustomSortDef.id)
                  : (filter.sort_by ?? "name") === col.sortField;
                const isSortDesc = activeCustomSortDef
                  ? Boolean(customSort?.desc)
                  : Boolean(filter.sort_desc);
                const isResizing = dragWidth?.colId === col.id;
                return (
                  <div
                    key={col.id}
                    role="columnheader"
                    aria-colindex={colIndex + 1}
                    aria-sort={
                      isSorted ? (isSortDesc ? "descending" : "ascending") : "none"
                    }
                    className={[
                      "grid-header-cell",
                      col.frozen ? "grid-header-cell--frozen" : "",
                      col.numeric ? "grid-header-cell--numeric" : "",
                      isSorted ? "grid-header-cell--sorted" : "",
                    ]
                      .filter(Boolean)
                      .join(" ")}
                    style={{ width: `${width}px` }}
                  >
                    {col.sortField ? (
                      <button
                        type="button"
                        className="grid-header-sort-btn"
                        data-testid={col.customDef ? `sort-custom-col-${col.customDef.id}` : undefined}
                        onClick={() => handleSortClick(col.sortField)}
                      >
                        <span>{colLabel}</span>
                        {isSorted && (
                          <span
                            className="grid-header-sort-arrow"
                            aria-label={
                              isSortDesc ? t("register-sort-desc") : t("register-sort-asc")
                            }
                          >
                            {isSortDesc ? "↓" : "↑"}
                          </span>
                        )}
                      </button>
                    ) : (
                      <span>{colLabel}</span>
                    )}
                    <div
                      className={
                        isResizing
                          ? "col-resize-handle col-resize-handle--active"
                          : "col-resize-handle"
                      }
                      data-testid={`col-resize-handle-${col.id}`}
                      title={t("register-col-resize-hint")}
                      onMouseDown={(e) => startColumnResize(e, col.id, width)}
                      onClick={(e) => e.stopPropagation()}
                      onDoubleClick={(e) => {
                        e.stopPropagation();
                        resetColumnWidth(col.id);
                      }}
                    />
                  </div>
                );
              })}
            </div>

            {/* Virtualized body */}
            {sortedRows.length === 0 ? (
              <div style={{ padding: "24px", position: "sticky", left: 0, maxWidth: "min(100%, 560px)" }}>
                {activeFilterChips.length > 0 ? (
                  <EmptyState
                    variant="filtered"
                    testId="register-empty-state"
                    message={
                      effectiveStatusFilter === "closed"
                        ? t("status-filter-empty-closed")
                        : t("register-empty")
                    }
                    actionLabel={t("register-active-filters-reset")}
                    onAction={handleResetAllFilters}
                    actionTestId="register-empty-reset-btn"
                  />
                ) : (
                  <EmptyState
                    variant="default"
                    testId="register-empty-state"
                    message={t("register-empty-no-accounts")}
                    actionLabel={onAddAccount && !readOnly ? `+ ${t("nav-add-account")}` : undefined}
                    onAction={onAddAccount && !readOnly ? onAddAccount : undefined}
                    actionTestId="register-empty-add-account-btn"
                  />
                )}
              </div>
            ) : (
              <div
                style={{
                  position: "relative",
                  height: `${rowVirtualizer.getTotalSize()}px`,
                  width: `${totalWidth}px`,
                }}
              >
                {virtualItems.map((vRow) => {
                  const row = sortedRows[vRow.index];
                  if (!row) {
                    return null;
                  }
                  const isActiveRow = safeRowIndex === vRow.index;
                  const rowEditing = editing?.rowId === row.id ? editing : null;
                  const rowCustomEditing =
                    customEditing?.rowId === row.id ? customEditing : null;

                  return (
                    <RegisterGridRow
                      client={client}
                      key={row.id}
                      row={row}
                      rowIndex={vRow.index}
                      translateY={vRow.start - headerHeight}
                      totalWidth={totalWidth}
                      rowHeight={rowHeight}
                      visibleColumns={visibleColumns}
                      columnWidths={effectiveWidths}
                      isActiveRow={isActiveRow}
                      activeColIndex={isActiveRow ? safeColIndex : -1}
                      rowEditing={rowEditing}
                      rowCustomEditing={rowCustomEditing}
                      balanceInvalidDraft={invalidDrafts.get(balanceDraftKey(row.id))}
                      rowCustomInvalidDrafts={customInvalidDraftsByRow.get(row.id)}
                      rowCustomValues={customValuesByRow.get(row.id)}
                      attachmentCount={attachmentCountByAccount.get(row.id) ?? 0}
                      reportingCurrency={reportingCurrency}
                      reportingScale={reportingScale}
                      today={today}
                      maskAmounts={maskAmounts}
                      lockEpoch={lockEpoch}
                      readOnly={readOnly}
                      onCellClick={handleCellClick}
                      onCellDoubleClick={handleCellDoubleClick}
                      onSelectRow={onSelectRow}
                      onOpenAttachments={onOpenAttachments}
                      onOpenLogin={handleOpenLoginSync}
                      onRowContextMenu={handleRowContextMenu}
                      onOpenRowMenu={handleOpenRowMenuAtButton}
                      onBalanceEditorChange={handleBalanceEditorChange}
                      onBalanceEditorPaste={handleEditorPaste}
                      onBalanceEditorBlur={handleBalanceEditorBlur}
                      onBalanceEditorKeyDown={handleBalanceEditorKeyDown}
                      onCustomBoolChange={handleCustomBoolChange}
                      onCustomEditorChange={handleCustomEditorChange}
                      onCustomEditorPaste={handleCustomEditorPaste}
                      onCustomEditorBlur={handleCustomEditorBlur}
                      onCustomEditorKeyDown={handleCustomEditorKeyDown}
                      onStartCustomEdit={startCustomEdit}
                      editorInputRef={editorInputRef}
                      customEditorRef={customEditorRef}
                      onRowRender={onRowRender}
                    />
                  );
                })}
              </div>
            )}
          </div>
        </div>

        <div className="grid-keyboard-bar">
          <span>{t("register-keyboard-hint")}</span>
          {balanceExprPreview && (
            <span
              className="balance-expr-preview mono-num"
              aria-live="polite"
              data-testid="register-balance-expr-preview"
            >
              {balanceExprPreview}
            </span>
          )}
          {activeRow?.login_url && (
            <button
              type="button"
              className="btn-sm btn-subtle"
              onClick={() => void handleOpenLogin(activeRow.login_url!)}
            >
              {t("register-open-login")}: {activeRow.name}
            </button>
          )}
        </div>
      </div>

      <FooterAndSnapshot
        defaultCollapsed
        collapsed={footerCollapsed}
        onCollapsedChange={onFooterCollapsedChange}
        footer={effectiveFooter}
        snapshot={view.snapshot}
        rows={sortedRows}
        reportingCurrency={reportingCurrency}
        reportingScale={reportingScale}
        isFiltered={isFiltered}
        activePersonName={activePerson?.preferred_name ?? null}
        showCardTotals={registerTab === "cards"}
        today={today}
        maskAmounts={maskAmounts}
        onOpenNeedsReview={onOpenNeedsReview}
      />
    </section>
  );
});
