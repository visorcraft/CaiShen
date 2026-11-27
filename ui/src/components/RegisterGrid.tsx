import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ClipboardEvent,
  type KeyboardEvent,
} from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { useI18n } from "@/i18n/I18nProvider";
import { localizeFieldName } from "@/i18n/fieldLabels";
import {
  computeUtilizationDecimalString,
  defaultCurrencyScale,
  formatInvalidPasteForInput,
  minorUnitsToEditableString,
  trySanitizeMoneyInput,
} from "@/i18n/format";
import type { StaticMessageId } from "@/i18n/keys";
import { createIdempotencyKey, normalizeIpcError, type CaiShenClient } from "@/ipc/client";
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
  UndoResponseDto,
} from "@/ipc/types";
import { DENSITY_ROW_HEIGHTS, type DensityMode } from "@/themes/themes";
import { FooterAndSnapshot } from "./FooterAndSnapshot";
import { StalenessBadge, localizeBucket, localizeKind } from "./StalenessBadge";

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

const ALL_COLUMNS: readonly ColumnDef[] = [
  { id: "name", labelKey: "col-name", defaultWidth: 265, frozen: true, sortField: "name" },
  { id: "owners", labelKey: "col-owners", defaultWidth: 165 },
  { id: "balance", labelKey: "col-balance", defaultWidth: 145, numeric: true },
  { id: "staleness", labelKey: "col-staleness", defaultWidth: 120 },
  { id: "last_checked", labelKey: "col-last-checked", defaultWidth: 130, sortField: "last_checked" },
  { id: "kind", labelKey: "col-kind", defaultWidth: 130, sortField: "kind" },
  { id: "bucket", labelKey: "col-bucket", defaultWidth: 120, sortField: "bucket" },
  { id: "credit_limit", labelKey: "col-credit-limit", defaultWidth: 130, numeric: true, sortField: "credit_limit" },
  { id: "utilization", labelKey: "col-utilization", defaultWidth: 110, numeric: true },
  { id: "pending_amount", labelKey: "col-pending", defaultWidth: 120, numeric: true, sortField: "pending_amount" },
  { id: "annual_fee", labelKey: "col-annual-fee", defaultWidth: 115, numeric: true, sortField: "annual_fee" },
  { id: "due_day", labelKey: "col-due-day", defaultWidth: 90, numeric: true, sortField: "due_day" },
  { id: "statement_close_day", labelKey: "col-close-day", defaultWidth: 95, numeric: true, sortField: "statement_close_day" },
  { id: "last4", labelKey: "col-last4", defaultWidth: 90, sortField: "last4" },
  { id: "login", labelKey: "col-login", defaultWidth: 165 },
  { id: "notes", labelKey: "col-notes", defaultWidth: 220, sortField: "notes" },
] as const;

export type RegisterTabId = "all" | "cards" | "cash" | "investments" | "retirement" | "loans";

export const REGISTER_TABS: readonly {
  readonly id: RegisterTabId;
  readonly labelKey: StaticMessageId;
  readonly kinds?: readonly string[];
}[] = [
  { id: "all", labelKey: "register-all-accounts" },
  { id: "cards", labelKey: "register-cards", kinds: ["credit_card", "debit_card"] },
  { id: "cash", labelKey: "register-cash", kinds: ["checking", "savings", "cash", "gift_card"] },
  {
    id: "investments",
    labelKey: "register-investments",
    kinds: ["brokerage", "crypto_exchange", "crypto_wallet", "receivable", "expected_inflow", "other_asset"],
  },
  { id: "retirement", labelKey: "register-retirement", kinds: ["retirement", "education"] },
  { id: "loans", labelKey: "register-loans", kinds: ["loan"] },
] as const;

function buildAllColumns(customDefs: readonly CustomColumnDefDto[]): ColumnDef[] {
  const customCols: ColumnDef[] = [...customDefs]
    .sort((a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name) || a.id - b.id)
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

function defaultLayout(columns: readonly ColumnDef[]): RegisterLayoutDto {
  return {
    order: columns.map((c) => c.id),
    hidden: [],
    widths: Object.fromEntries(columns.map((c) => [c.id, c.defaultWidth])),
  };
}

function normalizeLayout(
  columns: readonly ColumnDef[],
  saved?: RegisterLayoutDto | null,
): RegisterLayoutDto {
  const colById = new Map(columns.map((c) => [c.id, c]));
  const base = defaultLayout(columns);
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
  locale: string,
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
    try {
      const aBig = BigInt(aRaw);
      const bBig = BigInt(bRaw);
      cmp = aBig < bBig ? -1 : aBig > bBig ? 1 : 0;
    } catch {
      cmp = aRaw.localeCompare(bRaw, locale);
    }
  } else if (def.col_type === "boolean") {
    const aNum = aRaw === "true" ? 1 : 0;
    const bNum = bRaw === "true" ? 1 : 0;
    cmp = aNum - bNum;
  } else {
    cmp = aRaw.localeCompare(bRaw, locale);
  }

  if (cmp !== 0) {
    return cmp * factor;
  }
  return a.name.localeCompare(b.name, locale);
}

function compareByField(
  a: AccountRowDto,
  b: AccountRowDto,
  field: string,
  desc: boolean,
  locale: string,
): number {
  const factor = desc ? -1 : 1;
  let cmp = 0;

  switch (field) {
    case "name":
      cmp = a.name.localeCompare(b.name, locale);
      break;
    case "kind":
      cmp = a.kind.localeCompare(b.kind, locale);
      break;
    case "bucket":
      cmp = a.bucket.localeCompare(b.bucket, locale);
      break;
    case "last_checked":
      cmp = (a.last_checked ?? "").localeCompare(b.last_checked ?? "");
      break;
    case "last4":
      cmp = (a.last4 ?? "").localeCompare(b.last4 ?? "");
      break;
    case "notes":
      cmp = (a.notes ?? "").localeCompare(b.notes ?? "", locale);
      break;
    case "due_day":
      cmp = (a.due_day ?? -1) - (b.due_day ?? -1);
      break;
    case "statement_close_day":
      cmp = (a.statement_close_day ?? -1) - (b.statement_close_day ?? -1);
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
      const aBig = aStr ? BigInt(aStr) : -1n;
      const bBig = bStr ? BigInt(bStr) : -1n;
      cmp = aBig < bBig ? -1 : aBig > bBig ? 1 : 0;
      break;
    }
    default:
      cmp = 0;
  }

  if (cmp !== 0) {
    return cmp * factor;
  }
  // SPEC.md section 6: single-column sort always breaks ties by name.
  return a.name.localeCompare(b.name, locale);
}

/**
 * Recomputes visible footer totals accurately when a client-side custom-column
 * filter narrows `sortedRows`, while keeping unfiltered household totals intact.
 */
function computeFilteredFooter(
  rows: readonly AccountRowDto[],
  baseFooter: FooterDto,
  personId: number | null | undefined,
  reportingCurrency: string,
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
    const isClosed = Boolean(row.closed_on);
    const isLiability = row.bucket === "liability";

    if (row.kind === "credit_card" && !isClosed) {
      if (row.currency.trim().toUpperCase() === reportingUpper) {
        if (row.credit_limit_minor) {
          try {
            cardLimit += BigInt(row.credit_limit_minor);
          } catch {
            // ignore malformed
          }
        }
        if (row.pending_amount_minor) {
          try {
            pendingTotal += BigInt(row.pending_amount_minor);
          } catch {
            // ignore malformed
          }
        }
        if (row.annual_fee_minor) {
          try {
            annualFeeTotal += BigInt(row.annual_fee_minor);
          } catch {
            // ignore malformed
          }
        }
      }
      if (row.converted_balance_minor != null && row.converted_balance_minor.trim() !== "") {
        try {
          openCardBalanceTotal += BigInt(row.converted_balance_minor);
          sawOpenCardBalance = true;
        } catch {
          // ignore malformed
        }
      }
    }

    // Closed non-debt accounts never count in visible totals (SPEC.md §§6, 8).
    if (isClosed && !isLiability) {
      continue;
    }

    if (row.balance_minor == null || row.converted_balance_minor == null) {
      visibleExcluded += 1;
      continue;
    }

    let amt: bigint;
    try {
      amt = BigInt(row.converted_balance_minor);
    } catch {
      visibleExcluded += 1;
      continue;
    }

    // Closed debt with zero balance is settled and excluded from totals.
    if (isClosed && isLiability && amt === 0n) {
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
}

interface EditingState {
  rowId: number;
  value: string;
  baseVersion: number;
  invalid: boolean;
}

interface CustomEditingState {
  rowId: number;
  defId: number;
  value: string;
  baseVersion: number;
  invalid: boolean;
}

export interface RegisterGridProps {
  client: CaiShenClient;
  registerTab: RegisterTabId;
  onRegisterTabChange: (tab: RegisterTabId) => void;
  view: AccountsViewDto;
  people: PersonDto[];
  filter: RegisterFilterDto;
  onFilterChange: (next: RegisterFilterDto) => void;
  today: string;
  reportingCurrency: string;
  reportingScale: number;
  density: DensityMode;
  savedLayout?: RegisterLayoutDto | null;
  onSaveLayout: (registerKey: string, layout: RegisterLayoutDto) => void;
  onDataUpdated: () => Promise<void>;
  onLockedError: () => void;
  onSelectRow: (row: AccountRowDto) => void;
  highlightedRowId?: number | null;
  customColumnDefs?: CustomColumnDefDto[];
  customColumnValues?: CustomColumnValueDto[];
  attachmentsMeta?: AttachmentMetaDto[];
  readOnly?: boolean;
  isMobile?: boolean;
  onOpenCustomColumns?: () => void;
  onOpenAttachments?: (row: AccountRowDto) => void;
}

export function RegisterGrid({
  client,
  registerTab,
  onRegisterTabChange,
  view,
  people,
  filter,
  onFilterChange,
  today,
  reportingCurrency,
  reportingScale,
  density,
  savedLayout,
  onSaveLayout,
  onDataUpdated,
  onLockedError,
  onSelectRow,
  highlightedRowId,
  customColumnDefs = [],
  customColumnValues = [],
  attachmentsMeta = [],
  readOnly = false,
  isMobile = false,
  onOpenCustomColumns,
  onOpenAttachments,
}: RegisterGridProps) {
  const { locale, t, formatMoney, formatDate, formatPercent, formatError } = useI18n();
  const gridRef = useRef<HTMLDivElement | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const headerRef = useRef<HTMLDivElement | null>(null);
  const cancelBlurRef = useRef(false);
  const cancelCustomBlurRef = useRef(false);
  const editorInputRef = useRef<HTMLInputElement | null>(null);
  const customEditorRef = useRef<HTMLInputElement | null>(null);
  const activeRowIdRef = useRef<number | null>(null);

  const [headerHeight, setHeaderHeight] = useState(36);

  const accountCustomDefs = useMemo(
    () => customColumnDefs.filter((d) => d.register === "account"),
    [customColumnDefs],
  );
  const allColumns = useMemo(() => buildAllColumns(accountCustomDefs), [accountCustomDefs]);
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
  const layout = useMemo(() => normalizeLayout(allColumns, savedLayout), [allColumns, savedLayout]);
  const [showColumnMenu, setShowColumnMenu] = useState(false);

  const [activeCell, setActiveCell] = useState<{ rowIndex: number; colIndex: number }>({
    rowIndex: 0,
    colIndex: 0,
  });
  const [editing, setEditing] = useState<EditingState | null>(null);
  const [customEditing, setCustomEditing] = useState<CustomEditingState | null>(null);
  const [invalidDrafts, setInvalidDrafts] = useState<Map<string, InvalidDraftEntry>>(
    () => new Map(),
  );
  const [customSort, setCustomSort] = useState<{ defId: number; desc: boolean } | null>(null);
  const [customFilter, setCustomFilter] = useState<{ defId: number; query: string } | null>(null);
  const [banner, setBanner] = useState<{ kind: "success" | "warning" | "error"; text: string } | null>(
    null,
  );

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

  const totalWidth = useMemo(
    () => visibleColumns.reduce((sum, col) => sum + (layout.widths[col.id] ?? col.defaultWidth), 0),
    [visibleColumns, layout.widths],
  );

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

  const sortedRows = useMemo(() => {
    let rows = [...view.rows];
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

    if (activeCustomSortDef && customSort) {
      return rows.sort((a, b) =>
        compareByCustomDef(a, b, activeCustomSortDef, customValueMap, customSort.desc, locale),
      );
    }

    const sortField = filter.sort_by && !SECRET_COLUMN_BLOCKLIST.has(filter.sort_by)
      ? filter.sort_by
      : "name";
    const desc = Boolean(filter.sort_desc);
    return rows.sort((a, b) => compareByField(a, b, sortField, desc, locale));
  }, [
    view.rows,
    activeCustomFilterDef,
    customFilter,
    activeCustomSortDef,
    customSort,
    customValueMap,
    filter.sort_by,
    filter.sort_desc,
    locale,
    formatMoney,
    reportingCurrency,
    reportingScale,
    t,
  ]);

  // Measure sticky header height for accurate scrollMargin & scrollPaddingStart.
  useEffect(() => {
    const h = headerRef.current?.offsetHeight ?? 0;
    if (h > 0 && h !== headerHeight) {
      setHeaderHeight(h);
    }
  }, [headerHeight, visibleColumns.length]);

  const rowHeight = DENSITY_ROW_HEIGHTS[density];

  const rowVirtualizer = useVirtualizer({
    count: sortedRows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => rowHeight,
    overscan: 8,
    scrollMargin: headerHeight,
    scrollPaddingStart: headerHeight,
    initialRect: { width: 1200, height: 600 },
  });

  useEffect(() => {
    rowVirtualizer.measure();
  }, [rowHeight, headerHeight, rowVirtualizer]);

  const virtualItems = rowVirtualizer.getVirtualItems();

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

  // If virtual scroll unmounts the currently edited row (or filter hides it),
  // preserve any invalid/in-progress draft and clear active editing so keyboard nav never deadlocks.
  useEffect(() => {
    if (!editing && !customEditing) {
      return;
    }
    const mountedRowIds = new Set<number>();
    for (const vItem of virtualItems) {
      const row = sortedRows[vItem.index];
      if (row) {
        mountedRowIds.add(row.id);
      }
    }
    if (editing && !mountedRowIds.has(editing.rowId)) {
      if (editing.invalid) {
        setInvalidDraft(balanceDraftKey(editing.rowId), {
          value: editing.value,
          baseVersion: editing.baseVersion,
        });
      }
      setEditing(null);
    }
    if (customEditing && !mountedRowIds.has(customEditing.rowId)) {
      if (customEditing.invalid) {
        setInvalidDraft(customDraftKey(customEditing.defId, customEditing.rowId), {
          value: customEditing.value,
          baseVersion: customEditing.baseVersion,
        });
      }
      setCustomEditing(null);
    }
  }, [virtualItems, sortedRows, editing, customEditing, setInvalidDraft]);

  const scrollColumnIntoView = useCallback(
    (colIndex: number) => {
      const scroller = scrollRef.current;
      if (!scroller || colIndex < 0 || colIndex >= visibleColumns.length) {
        return;
      }
      if (colIndex === 0) {
        // Column 0 is sticky/frozen on the left.
        return;
      }
      let colLeft = 0;
      for (let i = 0; i < colIndex; i += 1) {
        const c = visibleColumns[i]!;
        colLeft += layout.widths[c.id] ?? c.defaultWidth;
      }
      const targetCol = visibleColumns[colIndex]!;
      const colWidth = layout.widths[targetCol.id] ?? targetCol.defaultWidth;
      const colRight = colLeft + colWidth;
      const frozenCol = visibleColumns[0];
      const frozenWidth = frozenCol
        ? (layout.widths[frozenCol.id] ?? frozenCol.defaultWidth)
        : 0;
      const visibleLeft = scroller.scrollLeft + frozenWidth;
      const visibleRight = scroller.scrollLeft + scroller.clientWidth;

      if (colLeft < visibleLeft) {
        scroller.scrollLeft = Math.max(0, colLeft - frozenWidth);
      } else if (scroller.clientWidth > 0 && colRight > visibleRight) {
        scroller.scrollLeft = Math.max(0, colRight - scroller.clientWidth);
      }
    },
    [layout.widths, visibleColumns],
  );

  useEffect(() => {
    if (highlightedRowId !== null && highlightedRowId !== undefined) {
      const idx = sortedRows.findIndex((r) => r.id === highlightedRowId);
      if (idx >= 0) {
        activeRowIdRef.current = highlightedRowId;
        setActiveCell((prev) => ({ rowIndex: idx, colIndex: prev.colIndex }));
        rowVirtualizer.scrollToIndex(idx, { align: "auto" });
      }
    }
  }, [highlightedRowId, sortedRows, rowVirtualizer]);

  useEffect(() => {
    if (editing && editorInputRef.current) {
      editorInputRef.current.focus();
    }
  }, [editing?.rowId]);

  useEffect(() => {
    if (customEditing && customEditorRef.current) {
      customEditorRef.current.focus();
    }
  }, [customEditing?.rowId, customEditing?.defId]);

  const activePerson = useMemo(
    () => people.find((p) => p.id === filter.person_id) ?? null,
    [people, filter.person_id],
  );

  const isFiltered = Boolean(
    filter.person_id != null ||
      (filter.filter_field && filter.filter_value && filter.filter_value.trim().length > 0) ||
      hasActiveCustomFilter ||
      (filter.kinds && filter.kinds.length > 0) ||
      filter.include_closed ||
      filter.include_entities === false,
  );

  const effectiveFooter = useMemo<FooterDto>(() => {
    if (!hasActiveCustomFilter) {
      return view.footer;
    }
    return computeFilteredFooter(
      sortedRows,
      view.footer,
      filter.person_id,
      reportingCurrency,
    );
  }, [hasActiveCustomFilter, sortedRows, view.footer, filter.person_id, reportingCurrency]);

  const updateLayout = (next: RegisterLayoutDto) => {
    onSaveLayout(registerKey, next);
  };

  const toggleColumnVisibility = (colId: string) => {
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
  };

  const moveColumn = (colId: string, delta: -1 | 1) => {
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
  };

  const resizeColumn = (colId: string, widthPx: number) => {
    const clamped = Math.max(70, Math.min(600, Math.round(widthPx)));
    updateLayout({
      ...layout,
      widths: { ...layout.widths, [colId]: clamped },
    });
  };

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
    const nextDesc = current === sortField ? !filter.sort_desc : false;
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
      const preserved = invalidDrafts.get(key);
      const currentRaw = customValueMap.get(`${def.id}:${row.id}`) ?? "";
      const initial =
        seedValue !== undefined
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
      });
      setBanner(null);
    },
    [customValueMap, invalidDrafts, readOnly, reportingScale],
  );

  const commitCustomEdit = useCallback(
    async (
      row: AccountRowDto,
      def: CustomColumnDefDto,
      rawValue: string,
      baseVersion: number,
      opts?: { closeOnInvalid?: boolean; restoreGridFocus?: boolean },
    ): Promise<boolean> => {
      const key = customDraftKey(def.id, row.id);
      const trimmed = rawValue.trim();
      let payloadText: string | null = null;

      if (rawValue.length > 0 && trimmed.length > 0) {
        if (def.col_type === "money") {
          const sanitizedRes = trySanitizeMoneyInput(rawValue, locale);
          if (!sanitizedRes.ok) {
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
                sanitizedRes.reason === "multi_cell"
                  ? t("register-invalid-money-multicell")
                  : t("ccol-value-invalid", { column: def.name }),
            });
            return false;
          }
          try {
            payloadText = await client.parseMoneyInput(sanitizedRes.value, reportingCurrency);
          } catch (err) {
            const ipcErr = normalizeIpcError(err);
            if (ipcErr.code === "locked") {
              onLockedError();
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
          }
        } else {
          payloadText = trimmed;
        }
      } else if (def.col_type === "money" && /[\t\r\n]/.test(rawValue)) {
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

      try {
        await client.setCustomColumnValue({
          column_def_id: def.id,
          record_id: row.id,
          value_text: payloadText,
          expected_version: baseVersion,
        });
        clearInvalidDraft(key);
        setCustomEditing(null);
        setBanner({
          kind: "success",
          text:
            payloadText === null
              ? t("ccol-value-cleared", { column: def.name, row: row.name })
              : t("ccol-value-saved", { column: def.name, row: row.name }),
        });
        await onDataUpdated();
        if (opts?.restoreGridFocus) {
          gridRef.current?.focus();
        }
        return true;
      } catch (err) {
        const ipcErr = normalizeIpcError(err);
        if (ipcErr.code === "locked") {
          onLockedError();
          return false;
        }
        if (ipcErr.code === "conflict") {
          setBanner({
            kind: "warning",
            text: t("register-conflict-banner", {
              name: row.name,
              version: row.version,
            }),
          });
          setInvalidDraft(key, { value: rawValue, baseVersion: row.version });
          setCustomEditing(null);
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
      }
    },
    [
      clearInvalidDraft,
      client,
      locale,
      onDataUpdated,
      onLockedError,
      reportingCurrency,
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
      const preserved = invalidDrafts.get(key);
      const scale = row.currency_scale ?? defaultCurrencyScale(row.currency);
      const initial =
        seedValue !== undefined
          ? seedValue
          : preserved !== undefined
            ? preserved.value
            : minorUnitsToEditableString(row.balance_minor, scale);
      const baseVersion =
        seedValue === undefined && preserved !== undefined
          ? preserved.baseVersion
          : row.version;
      setCustomEditing(null);
      setEditing({
        rowId: row.id,
        value: initial,
        baseVersion,
        invalid: seedValue === undefined && preserved !== undefined,
      });
      setBanner(null);
    },
    [invalidDrafts, readOnly],
  );

  const commitBalanceEdit = useCallback(
    async (
      row: AccountRowDto,
      rawValue: string,
      baseVersion: number,
      opts?: { closeOnInvalid?: boolean; restoreGridFocus?: boolean },
    ): Promise<boolean> => {
      const key = balanceDraftKey(row.id);
      const trimmed = rawValue.trim();
      let amountMinor: string | null = null;

      if (rawValue.length > 0 && trimmed.length > 0) {
        const sanitizedRes = trySanitizeMoneyInput(rawValue, locale);
        if (!sanitizedRes.ok) {
          // SPEC.md sec 6: invalid money stays in cell without writing.
          setInvalidDraft(key, { value: rawValue, baseVersion });
          if (opts?.closeOnInvalid) {
            setEditing(null);
          } else {
            setEditing({
              rowId: row.id,
              value: rawValue,
              baseVersion,
              invalid: true,
            });
          }
          setBanner({
            kind: "error",
            text:
              sanitizedRes.reason === "multi_cell"
                ? t("register-invalid-money-multicell")
                : t("register-invalid-money"),
          });
          return false;
        }
        try {
          amountMinor = await client.parseMoneyInput(sanitizedRes.value, row.currency);
        } catch (err) {
          const ipcErr = normalizeIpcError(err);
          if (ipcErr.code === "locked") {
            onLockedError();
            return false;
          }
          // SPEC.md sec 6 / PLAN.md Task 7 Step 3: invalid money stays in cell without writing.
          setInvalidDraft(key, { value: rawValue, baseVersion });
          if (opts?.closeOnInvalid) {
            setEditing(null);
          } else {
            setEditing({
              rowId: row.id,
              value: rawValue,
              baseVersion,
              invalid: true,
            });
          }
          setBanner({ kind: "error", text: t("register-invalid-money") });
          return false;
        }
      } else if (/[\t\r\n]/.test(rawValue)) {
        setInvalidDraft(key, { value: rawValue, baseVersion });
        if (opts?.closeOnInvalid) {
          setEditing(null);
        } else {
          setEditing({
            rowId: row.id,
            value: rawValue,
            baseVersion,
            invalid: true,
          });
        }
        setBanner({ kind: "error", text: t("register-invalid-money-multicell") });
        return false;
      }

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
        });
        if (res.outcome === "conflict") {
          const refreshedVersion = res.current_version ?? res.row.version;
          // Retain the user's draft for explicit retry against the refreshed version.
          setInvalidDraft(key, { value: rawValue, baseVersion: refreshedVersion });
          setEditing(null);
          setBanner({
            kind: "warning",
            text: t("register-conflict-banner", {
              name: row.name,
              version: refreshedVersion,
            }),
          });
          await onDataUpdated();
          if (opts?.restoreGridFocus) {
            gridRef.current?.focus();
          }
          return false;
        }
        clearInvalidDraft(key);
        setEditing(null);
        if (amountMinor === null) {
          setBanner({ kind: "success", text: t("review-saved-cleared", { name: row.name }) });
        } else {
          setBanner({ kind: "success", text: t("review-saved-applied", { name: row.name }) });
        }
        await onDataUpdated();
        if (opts?.restoreGridFocus) {
          gridRef.current?.focus();
        }
        return true;
      } catch (err) {
        const ipcErr = normalizeIpcError(err);
        if (ipcErr.code === "locked") {
          onLockedError();
          return false;
        }
        setBanner({ kind: "error", text: formatError(ipcErr.code) });
        return false;
      }
    },
    [
      clearInvalidDraft,
      client,
      formatError,
      locale,
      onDataUpdated,
      onLockedError,
      setInvalidDraft,
      t,
      today,
    ],
  );

  const handleConfirmUnchanged = useCallback(
    async (row: AccountRowDto) => {
      try {
        const res = await client.saveBalance({
          account_id: row.id,
          expected_version: row.version,
          idempotency_key: createIdempotencyKey(),
          edit: { kind: "confirm_unchanged" },
        });
        if (res.outcome === "conflict") {
          setBanner({
            kind: "warning",
            text: t("register-conflict-banner", {
              name: row.name,
              version: res.current_version ?? res.row.version,
            }),
          });
        } else {
          setBanner({ kind: "success", text: t("review-saved-confirmed", { name: row.name }) });
        }
        await onDataUpdated();
      } catch (err) {
        const ipcErr = normalizeIpcError(err);
        if (ipcErr.code === "locked") {
          onLockedError();
          return;
        }
        setBanner({ kind: "error", text: formatError(ipcErr.code) });
      }
    },
    [client, formatError, onDataUpdated, onLockedError, t],
  );

  const handleUndo = useCallback(async () => {
    try {
      const res: UndoResponseDto = await client.undoLast();
      if (res.status === "undone" && res.row) {
        setBanner({ kind: "success", text: t("register-undo-success", { name: res.row.name }) });
        await onDataUpdated();
      } else if (res.reason === "version_mismatch" && res.row) {
        setBanner({ kind: "warning", text: t("register-undo-mismatch", { name: res.row.name }) });
        await onDataUpdated();
      } else {
        setBanner({ kind: "warning", text: t("register-undo-empty") });
      }
    } catch (err) {
      const ipcErr = normalizeIpcError(err);
      if (ipcErr.code === "locked") {
        onLockedError();
        return;
      }
      setBanner({ kind: "error", text: formatError(ipcErr.code) });
    }
  }, [client, formatError, onDataUpdated, onLockedError, t]);

  const handleOpenLogin = useCallback(
    async (url: string) => {
      try {
        await client.openLoginUrl(url);
      } catch (err) {
        const ipcErr = normalizeIpcError(err);
        setBanner({ kind: "error", text: formatError(ipcErr.code) });
      }
    },
    [client, formatError],
  );

  const moveSelection = useCallback(
    (nextRow: number, nextCol: number) => {
      if (sortedRows.length === 0 || visibleColumns.length === 0) {
        return;
      }
      const clampedRow = Math.max(0, Math.min(sortedRows.length - 1, nextRow));
      const clampedCol = Math.max(0, Math.min(visibleColumns.length - 1, nextCol));
      activeRowIdRef.current = sortedRows[clampedRow]?.id ?? null;
      setActiveCell({ rowIndex: clampedRow, colIndex: clampedCol });
      rowVirtualizer.scrollToIndex(clampedRow, { align: "auto" });
      scrollColumnIntoView(clampedCol);
    },
    [sortedRows, visibleColumns.length, rowVirtualizer, scrollColumnIntoView],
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
        } else {
          const balColIdx = visibleColumns.findIndex((c) => c.id === "balance");
          if (balColIdx >= 0) {
            moveSelection(safeRowIndex, balColIdx);
            startBalanceEdit(row);
          }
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

  const handleEditorPaste = (e: ClipboardEvent<HTMLInputElement>) => {
    const pasted = e.clipboardData.getData("text");
    if (!pasted) {
      return;
    }
    e.preventDefault();
    const res = trySanitizeMoneyInput(pasted, locale);
    if (res.ok) {
      setEditing((prev) => (prev ? { ...prev, value: res.value, invalid: false } : null));
      setBanner(null);
    } else {
      const preserved = formatInvalidPasteForInput(pasted);
      setEditing((prev) => {
        if (!prev) return null;
        setInvalidDraft(balanceDraftKey(prev.rowId), {
          value: preserved,
          baseVersion: prev.baseVersion,
        });
        return { ...prev, value: preserved, invalid: true };
      });
      setBanner({
        kind: "error",
        text:
          res.reason === "multi_cell"
            ? t("register-invalid-money-multicell")
            : t("register-invalid-money"),
      });
    }
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "10px", flex: 1, minHeight: 0 }}>
      <div className="register-toolbar">
        <div className="register-toolbar-row" style={{ justifyContent: "space-between" }}>
          <div className="chip-group" role="tablist" aria-label={t("register-title")}>
            {REGISTER_TABS.map((tab) => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={registerTab === tab.id}
                className="chip"
                aria-pressed={registerTab === tab.id}
                onClick={() => onRegisterTabChange(tab.id)}
              >
                {t(tab.labelKey)}
              </button>
            ))}
          </div>

          <div className="register-toolbar-row">
            <span className="tag-badge" data-testid="register-row-count">
              {t("register-row-count", { count: sortedRows.length })}
            </span>
            <button
              type="button"
              className="btn-sm"
              disabled={readOnly}
              onClick={() => void handleUndo()}
            >
              {t("nav-undo")}
            </button>
            {activeRow && (
              <button
                type="button"
                className="btn-sm"
                disabled={readOnly}
                onClick={() => void handleConfirmUnchanged(activeRow)}
              >
                {t("review-confirm-unchanged")}
              </button>
            )}
            <button
              type="button"
              className="btn-sm"
              aria-expanded={showColumnMenu}
              onClick={() => setShowColumnMenu((v) => !v)}
            >
              {t("register-columns-button")}
            </button>
            {onOpenCustomColumns && (
              <button
                type="button"
                className="btn-sm"
                disabled={readOnly}
                data-testid="register-custom-columns-btn"
                onClick={onOpenCustomColumns}
              >
                {t("ccol-open-button")}
              </button>
            )}
          </div>
        </div>

        {/* Person chip filters */}
        <div className="register-toolbar-row">
          <div className="chip-group" role="group" aria-label={t("nav-people")}>
            <button
              type="button"
              className="chip"
              aria-pressed={filter.person_id == null}
              onClick={() => onFilterChange({ ...filter, person_id: null })}
            >
              {t("register-person-all")}
            </button>
            {people
              .filter((p) => !p.archived)
              .map((person) => (
                <button
                  key={person.id}
                  type="button"
                  className="chip"
                  aria-pressed={filter.person_id === person.id}
                  data-person-chip={person.id}
                  onClick={() =>
                    onFilterChange({
                      ...filter,
                      person_id: filter.person_id === person.id ? null : person.id,
                    })
                  }
                >
                  <span
                    className="owner-dot"
                    style={{ background: person.color }}
                    aria-hidden="true"
                  />
                  <span>{person.preferred_name}</span>
                </button>
              ))}
          </div>

          <select
            aria-label={t("register-filter-field")}
            value={
              activeCustomFilterDef
                ? customColumnId(activeCustomFilterDef.id)
                : (filter.filter_field ?? "")
            }
            onChange={(e) => {
              const selected = e.target.value;
              const customId = parseCustomColumnId(selected);
              if (customId !== null) {
                setCustomFilter({ defId: customId, query: "" });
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
            />
          ) : filter.filter_field ? (
            <input
              type="text"
              aria-label={t("register-filter-value")}
              placeholder={t("register-filter-value-placeholder")}
              value={filter.filter_value ?? ""}
              onChange={(e) =>
                onFilterChange({
                  ...filter,
                  filter_value: e.target.value,
                })
              }
            />
          ) : null}

          <label className="checkbox-field" style={{ alignItems: "center" }}>
            <input
              type="checkbox"
              checked={Boolean(filter.include_closed)}
              onChange={(e) => onFilterChange({ ...filter, include_closed: e.target.checked })}
            />
            <span>{t("register-show-closed")}</span>
          </label>

          <label className="checkbox-field" style={{ alignItems: "center" }}>
            <input
              type="checkbox"
              checked={filter.include_entities !== false}
              onChange={(e) => onFilterChange({ ...filter, include_entities: e.target.checked })}
            />
            <span>{t("register-include-entities")}</span>
          </label>

          {isFiltered && (
            <button
              type="button"
              className="btn-sm btn-subtle"
              onClick={() => {
                setCustomFilter(null);
                onFilterChange({
                  ...filter,
                  person_id: null,
                  filter_field: null,
                  filter_value: null,
                  include_closed: false,
                  include_entities: true,
                });
              }}
            >
              {t("register-filter-clear")}
            </button>
          )}
        </div>
      </div>

      {showColumnMenu && (
        <div className="column-layout-panel" data-testid="column-layout-panel">
          <div className="modal-header">
            <strong>{t("register-columns-title")}</strong>
            <div style={{ display: "flex", gap: "8px" }}>
              <button
                type="button"
                className="btn-sm"
                onClick={() => updateLayout(defaultLayout(allColumns))}
              >
                {t("register-columns-reset")}
              </button>
              <button
                type="button"
                className="btn-sm btn-subtle"
                onClick={() => setShowColumnMenu(false)}
              >
                {t("settings-close")}
              </button>
            </div>
          </div>

          <div className="column-layout-list">
            {layout.order.map((colId, index) => {
              const col = columnById.get(colId);
              if (!col) {
                return null;
              }
              const colLabel = col.labelKey ? t(col.labelKey) : (col.customLabel ?? col.id);
              const isHidden = layout.hidden.includes(colId);
              const width = layout.widths[colId] ?? col.defaultWidth;
              return (
                <div key={colId} className="column-layout-item">
                  <label className="checkbox-field" style={{ alignItems: "center" }}>
                    <input
                      type="checkbox"
                      checked={!isHidden}
                      disabled={col.frozen}
                      onChange={() => toggleColumnVisibility(colId)}
                    />
                    <span>{colLabel}</span>
                  </label>
                  <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
                    <label style={{ fontSize: "11px", display: "inline-flex", alignItems: "center", gap: "4px" }}>
                      <span>{t("register-columns-width")}</span>
                      <input
                        type="number"
                        min={70}
                        max={600}
                        step={10}
                        style={{ width: "74px", padding: "3px 6px" }}
                        value={width}
                        onChange={(e) => resizeColumn(colId, Number(e.target.value))}
                      />
                    </label>
                    {!col.frozen && (
                      <>
                        <button
                          type="button"
                          className="btn-sm"
                          disabled={index <= 1}
                          onClick={() => moveColumn(colId, -1)}
                        >
                          {t("register-columns-move-left")}
                        </button>
                        <button
                          type="button"
                          className="btn-sm"
                          disabled={index >= layout.order.length - 1}
                          onClick={() => moveColumn(colId, 1)}
                        >
                          {t("register-columns-move-right")}
                        </button>
                      </>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {banner && (
        <div className={`banner banner--${banner.kind}`} role="alert" data-testid="register-banner">
          <span>{banner.text}</span>
          <button type="button" className="btn-sm btn-subtle" onClick={() => setBanner(null)}>
            {t("settings-close")}
          </button>
        </div>
      )}

      <div
        ref={gridRef}
        className="grid-shell"
        role="grid"
        aria-label={t("register-title")}
        aria-rowcount={sortedRows.length + 1}
        aria-colcount={visibleColumns.length}
        aria-activedescendant={activeCellId}
        tabIndex={0}
        onKeyDown={handleGridKeyDown}
        data-testid="register-grid"
      >
        <div ref={scrollRef} className="grid-scroll">
          <div className="grid-canvas" style={{ width: `${totalWidth}px` }}>
            {/* Header row */}
            <div ref={headerRef} className="grid-header" role="row" aria-rowindex={1}>
              {visibleColumns.map((col, colIndex) => {
                const width = layout.widths[col.id] ?? col.defaultWidth;
                const colLabel = col.labelKey ? t(col.labelKey) : (col.customLabel ?? col.id);
                const isSorted = activeCustomSortDef
                  ? col.id === customColumnId(activeCustomSortDef.id)
                  : (filter.sort_by ?? "name") === col.sortField;
                const isSortDesc = activeCustomSortDef
                  ? Boolean(customSort?.desc)
                  : Boolean(filter.sort_desc);
                return (
                  <div
                    key={col.id}
                    role="columnheader"
                    aria-colindex={colIndex + 1}
                    aria-sort={
                      isSorted ? (isSortDesc ? "descending" : "ascending") : "none"
                    }
                    className={`grid-header-cell ${col.frozen ? "grid-header-cell--frozen" : ""}`}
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
                  </div>
                );
              })}
            </div>

            {/* Virtualized body */}
            {sortedRows.length === 0 ? (
              <div style={{ padding: "24px", color: "var(--text-muted)" }}>{t("register-empty")}</div>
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
                  const scale = row.currency_scale ?? defaultCurrencyScale(row.currency);
                  const isActiveRow = safeRowIndex === vRow.index;
                  const ownerAccent = row.is_joint
                    ? "var(--color-joint-accent)"
                    : row.primary_owner_color || "var(--accent)";
                  const rowStyle = {
                    transform: `translateY(${vRow.start - headerHeight}px)`,
                    width: `${totalWidth}px`,
                    height: `${rowHeight}px`,
                    "--row-owner-accent": ownerAccent,
                  } as CSSProperties;

                  const utilization =
                    row.utilization ??
                    computeUtilizationDecimalString(row.balance_minor, row.credit_limit_minor);

                  return (
                    <div
                      key={row.id}
                      role="row"
                      aria-rowindex={vRow.index + 2}
                      className={`grid-row ${isActiveRow ? "grid-row--active" : ""}`}
                      style={rowStyle}
                      data-row-id={row.id}
                      data-joint={row.is_joint ? "true" : "false"}
                    >
                      {visibleColumns.map((col, colIndex) => {
                        const width = layout.widths[col.id] ?? col.defaultWidth;
                        const isSelected = isActiveRow && safeColIndex === colIndex;
                        const isEditingBalance =
                          col.id === "balance" && editing?.rowId === row.id;
                        const balanceInvalidDraft =
                          col.id === "balance"
                            ? invalidDrafts.get(balanceDraftKey(row.id))
                            : undefined;
                        const customInvalidDraft = col.customDef
                          ? invalidDrafts.get(customDraftKey(col.customDef.id, row.id))
                          : undefined;
                        const cellHasInvalidDraft = Boolean(
                          balanceInvalidDraft || customInvalidDraft,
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
                            onClick={() => {
                              activeRowIdRef.current = row.id;
                              setActiveCell({ rowIndex: vRow.index, colIndex });
                              scrollColumnIntoView(colIndex);
                              if (isMobile && col.id === "name") {
                                onSelectRow(row);
                              }
                            }}
                            onDoubleClick={() => {
                              if (col.id === "balance") {
                                startBalanceEdit(row);
                              } else if (col.customDef && col.customDef.col_type !== "boolean") {
                                startCustomEdit(row, col.customDef);
                              } else if (col.id === "name") {
                                onSelectRow(row);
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
                                <span style={{ overflow: "hidden", textOverflow: "ellipsis", fontWeight: 600 }}>
                                  {row.name}
                                </span>
                                {row.is_joint && (
                                  <span className="tag-badge tag-badge--joint">
                                    {t("badge-joint")}
                                  </span>
                                )}
                                {row.closed_on && (
                                  <span className="tag-badge">{t("badge-closed")}</span>
                                )}
                                <div style={{ marginLeft: "auto", display: "inline-flex", gap: "4px" }}>
                                  {onOpenAttachments && (
                                    <button
                                      type="button"
                                      className="btn-sm btn-subtle"
                                      data-testid={`row-attachments-btn-${row.id}`}
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        onOpenAttachments(row);
                                      }}
                                    >
                                      {(attachmentCountByAccount.get(row.id) ?? 0) > 0
                                        ? t("att-open-button-count", {
                                            count: attachmentCountByAccount.get(row.id) ?? 0,
                                          })
                                        : t("att-open-button")}
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    className="btn-sm btn-subtle"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      onSelectRow(row);
                                    }}
                                  >
                                    {t("register-inspect-row")}
                                  </button>
                                </div>
                              </>
                            )}

                            {col.id === "owners" && (
                              <span title={row.owner_names.join(", ")}>
                                {row.owner_names.join(", ")}
                              </span>
                            )}

                            {col.id === "balance" &&
                              (isEditingBalance ? (
                                <input
                                  ref={editorInputRef}
                                  type="text"
                                  className="grid-cell-editor"
                                  aria-label={`${row.name} ${t("col-balance")}`}
                                  aria-invalid={editing.invalid}
                                  data-testid={`balance-editor-${row.id}`}
                                  value={editing.value}
                                  onChange={(e) =>
                                    setEditing((prev) =>
                                      prev ? { ...prev, value: e.target.value, invalid: false } : null,
                                    )
                                  }
                                  onPaste={handleEditorPaste}
                                  onBlur={() => {
                                    if (cancelBlurRef.current) {
                                      cancelBlurRef.current = false;
                                      return;
                                    }
                                    if (editing && editing.rowId === row.id) {
                                      void commitBalanceEdit(row, editing.value, editing.baseVersion, {
                                        closeOnInvalid: true,
                                        restoreGridFocus: false,
                                      });
                                    }
                                  }}
                                  onKeyDown={(e) => {
                                    e.stopPropagation();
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
                                      void commitBalanceEdit(row, editing.value, editing.baseVersion, {
                                        closeOnInvalid: false,
                                        restoreGridFocus: true,
                                      }).finally(() => {
                                        cancelBlurRef.current = false;
                                      });
                                    } else if (e.key === "Tab") {
                                      e.preventDefault();
                                      cancelBlurRef.current = true;
                                      const delta = e.shiftKey ? -1 : 1;
                                      void commitBalanceEdit(row, editing.value, editing.baseVersion, {
                                        closeOnInvalid: true,
                                        restoreGridFocus: true,
                                      }).then((ok) => {
                                        cancelBlurRef.current = false;
                                        if (ok) {
                                          moveSelection(vRow.index, colIndex + delta);
                                          gridRef.current?.focus();
                                        }
                                      });
                                    }
                                  }}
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
                                <span data-testid={`balance-cell-${row.id}`}>
                                  {formatMoney(row.balance_minor, row.currency, scale)}
                                </span>
                              ))}

                            {col.id === "staleness" && <StalenessBadge staleness={row.staleness} />}

                            {col.id === "last_checked" && (
                              <span className="mono-num">{formatDate(row.last_checked)}</span>
                            )}

                            {col.id === "kind" && <span>{localizeKind(row.kind, t)}</span>}

                            {col.id === "bucket" && <span>{localizeBucket(row.bucket, t)}</span>}

                            {col.id === "credit_limit" && (
                              <span>{formatMoney(row.credit_limit_minor, row.currency, scale)}</span>
                            )}

                            {col.id === "utilization" && <span>{formatPercent(utilization)}</span>}

                            {col.id === "pending_amount" && (
                              <span>{formatMoney(row.pending_amount_minor, row.currency, scale)}</span>
                            )}

                            {col.id === "annual_fee" && (
                              <span>{formatMoney(row.annual_fee_minor, row.currency, scale)}</span>
                            )}

                            {col.id === "due_day" && <span>{row.due_day ?? t("balance-unknown-dash")}</span>}

                            {col.id === "statement_close_day" && (
                              <span>{row.statement_close_day ?? t("balance-unknown-dash")}</span>
                            )}

                            {col.id === "last4" && (
                              <span className="mono-num">{row.last4 ?? t("balance-unknown-dash")}</span>
                            )}

                            {col.id === "login" &&
                              (row.login_url ? (
                                <button
                                  type="button"
                                  className="btn-sm btn-subtle"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    void handleOpenLogin(row.login_url!);
                                  }}
                                >
                                  {row.login_username || t("register-open-login")}
                                </button>
                              ) : (
                                <span>{row.login_username ?? t("balance-unknown-dash")}</span>
                              ))}

                            {col.id === "notes" && (
                              <span title={row.notes ?? ""}>{row.notes ?? ""}</span>
                            )}

                            {col.customDef && (() => {
                              const def = col.customDef;
                              const rawVal = customValueMap.get(`${def.id}:${row.id}`) ?? null;
                              const isEditingCustom =
                                customEditing?.rowId === row.id &&
                                customEditing?.defId === def.id;

                              if (def.col_type === "boolean") {
                                return (
                                  <select
                                    aria-label={`${row.name} ${def.name}`}
                                    data-testid={`custom-cell-bool-${def.id}-${row.id}`}
                                    disabled={readOnly}
                                    value={rawVal ?? ""}
                                    onClick={(e) => e.stopPropagation()}
                                    onChange={(e) =>
                                      void commitCustomEdit(row, def, e.target.value, row.version)
                                    }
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
                                    aria-invalid={customEditing.invalid}
                                    data-testid={`custom-cell-editor-${def.id}-${row.id}`}
                                    placeholder={def.col_type === "date" ? "YYYY-MM-DD" : undefined}
                                    value={customEditing.value}
                                    onChange={(e) =>
                                      setCustomEditing((prev) =>
                                        prev
                                          ? { ...prev, value: e.target.value, invalid: false }
                                          : null,
                                      )
                                    }
                                    onPaste={(e) => {
                                      if (def.col_type !== "money") return;
                                      const pasted = e.clipboardData.getData("text");
                                      if (!pasted) return;
                                      e.preventDefault();
                                      const res = trySanitizeMoneyInput(pasted, locale);
                                      if (res.ok) {
                                        setCustomEditing((prev) =>
                                          prev
                                            ? { ...prev, value: res.value, invalid: false }
                                            : null,
                                        );
                                        setBanner(null);
                                      } else {
                                        const preserved = formatInvalidPasteForInput(pasted);
                                        setCustomEditing((prev) => {
                                          if (!prev) return null;
                                          setInvalidDraft(customDraftKey(def.id, row.id), {
                                            value: preserved,
                                            baseVersion: prev.baseVersion,
                                          });
                                          return { ...prev, value: preserved, invalid: true };
                                        });
                                        setBanner({
                                          kind: "error",
                                          text:
                                            res.reason === "multi_cell"
                                              ? t("register-invalid-money-multicell")
                                              : t("ccol-value-invalid", { column: def.name }),
                                        });
                                      }
                                    }}
                                    onBlur={() => {
                                      if (cancelCustomBlurRef.current) {
                                        cancelCustomBlurRef.current = false;
                                        return;
                                      }
                                      if (
                                        customEditing &&
                                        customEditing.rowId === row.id &&
                                        customEditing.defId === def.id
                                      ) {
                                        void commitCustomEdit(
                                          row,
                                          def,
                                          customEditing.value,
                                          customEditing.baseVersion,
                                          { closeOnInvalid: true, restoreGridFocus: false },
                                        );
                                      }
                                    }}
                                    onKeyDown={(e) => {
                                      e.stopPropagation();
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
                                        void commitCustomEdit(
                                          row,
                                          def,
                                          customEditing.value,
                                          customEditing.baseVersion,
                                          { closeOnInvalid: false, restoreGridFocus: true },
                                        ).finally(() => {
                                          cancelCustomBlurRef.current = false;
                                        });
                                      } else if (e.key === "Tab") {
                                        e.preventDefault();
                                        cancelCustomBlurRef.current = true;
                                        const delta = e.shiftKey ? -1 : 1;
                                        void commitCustomEdit(
                                          row,
                                          def,
                                          customEditing.value,
                                          customEditing.baseVersion,
                                          { closeOnInvalid: true, restoreGridFocus: true },
                                        ).then((ok) => {
                                          cancelCustomBlurRef.current = false;
                                          if (ok) {
                                            moveSelection(vRow.index, colIndex + delta);
                                            gridRef.current?.focus();
                                          }
                                        });
                                      }
                                    }}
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

                              if (def.col_type === "url" && rawVal) {
                                return (
                                  <div
                                    style={{ display: "inline-flex", alignItems: "center", gap: "4px", maxWidth: "100%" }}
                                    data-testid={`custom-cell-${def.id}-${row.id}`}
                                  >
                                    <button
                                      type="button"
                                      className="btn-sm btn-subtle"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        void handleOpenLogin(rawVal);
                                      }}
                                    >
                                      {t("ccol-open-url")}
                                    </button>
                                    <button
                                      type="button"
                                      className="btn-sm btn-subtle"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        startCustomEdit(row, def);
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
                                  : def.col_type === "money"
                                    ? formatMoney(rawVal, reportingCurrency, reportingScale)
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
                })}
              </div>
            )}
          </div>
        </div>

        <div className="grid-keyboard-bar">
          <span>{t("register-keyboard-hint")}</span>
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
        footer={effectiveFooter}
        snapshot={view.snapshot}
        rows={sortedRows}
        reportingCurrency={reportingCurrency}
        reportingScale={reportingScale}
        isFiltered={isFiltered}
        activePersonName={activePerson?.preferred_name ?? null}
        showCardTotals={registerTab === "cards"}
      />
    </div>
  );
}
