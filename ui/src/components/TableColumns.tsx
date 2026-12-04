// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
} from "react";
import { useI18n } from "@/i18n/I18nProvider";
import type { RegisterLayoutDto } from "@/ipc/types";
import { useContextMenu } from "./ContextMenu";

/**
 * Per-table column show/hide and order.
 *
 * State lives in `DeviceSettings.register_layouts` under `cols:<tableId>` so it persists per
 * device, shares the existing debounced save path, and is cleared by
 * Settings -> "Reset view & layout defaults" with no extra plumbing.
 */
const LAYOUT_KEY_PREFIX = "cols:";

export interface TableColumnDef {
  readonly id: string;
  readonly label: string;
  /** Structural column (row name, actions): always visible and pinned to its declared slot. */
  readonly locked?: boolean;
  /** Hidden until the user opts in. */
  readonly defaultHidden?: boolean;
  /** Backed by an encrypted secret column: never sortable, searchable, or TSV-exported. */
  readonly secret?: boolean;
}

interface TableColumnsContextValue {
  readonly layoutFor: (tableId: string) => RegisterLayoutDto | undefined;
  readonly saveLayout: (tableId: string, hidden: readonly string[], order: readonly string[]) => void;
}

const TableColumnsContext = createContext<TableColumnsContextValue | null>(null);

export interface TableColumnsProviderProps {
  registerLayouts: Readonly<Record<string, RegisterLayoutDto>>;
  onSaveRegisterLayout: (registerKey: string, layout: RegisterLayoutDto) => void;
  children: ReactNode;
}

export function TableColumnsProvider({
  registerLayouts,
  onSaveRegisterLayout,
  children,
}: TableColumnsProviderProps) {
  const value = useMemo<TableColumnsContextValue>(
    () => ({
      layoutFor: (tableId) => registerLayouts[`${LAYOUT_KEY_PREFIX}${tableId}`],
      saveLayout: (tableId, hidden, order) =>
        onSaveRegisterLayout(`${LAYOUT_KEY_PREFIX}${tableId}`, {
          order: [...order],
          hidden: [...hidden],
          widths: {},
        }),
    }),
    [onSaveRegisterLayout, registerLayouts],
  );
  return (
    <TableColumnsContext.Provider value={value}>{children}</TableColumnsContext.Provider>
  );
}

/**
 * Full persisted order for a table: known hideable ids follow `nextOrder`, while ids the table
 * is not rendering right now (e.g. Net worth `unallocated` outside its timeframe) keep the slots
 * they held in the previous saved order instead of drifting to the end.
 */
function mergeSavedOrder(
  nextOrder: readonly string[],
  previous: readonly string[],
  absentIds: readonly string[],
): string[] {
  if (previous.length === 0) {
    return [...nextOrder, ...absentIds];
  }
  const known = new Set(nextOrder);
  const merged: string[] = [];
  const seen = new Set<string>();
  let cursor = 0;
  for (const id of previous) {
    if (seen.has(id)) {
      continue;
    }
    seen.add(id);
    if (!known.has(id)) {
      merged.push(id);
      continue;
    }
    const next = nextOrder[cursor];
    if (next !== undefined) {
      merged.push(next);
      cursor += 1;
    }
  }
  for (; cursor < nextOrder.length; cursor += 1) {
    merged.push(nextOrder[cursor] as string);
  }
  return merged;
}

/**
 * Number of visible columns before a table's first total column, i.e. the colSpan for the
 * totals-row label cell. Pass every column the footer totals so the span follows the user's
 * column order; falls back to 1 when none of them is visible.
 */
export function leadingSpan(
  visibleIds: readonly string[],
  totalColIds: readonly string[],
): number {
  let first = -1;
  for (const id of totalColIds) {
    const index = visibleIds.indexOf(id);
    if (index >= 0 && (first < 0 || index < first)) {
      first = index;
    }
  }
  return first > 0 ? first : 1;
}

export interface TableColumnsController {
  /** True when the column should render. Locked columns are always visible. */
  readonly isVisible: (colId: string) => boolean;
  /** Number of rendered columns, including locked ones (for colSpan). */
  readonly visibleCount: number;
  /** Visible column ids in render order: map these to headers, cells, and footer cells. */
  readonly visibleIds: readonly string[];
  /** Every declared column id in render order (what the panel lists). */
  readonly orderedIds: readonly string[];
  /** Trigger button; place it in the table toolbar. */
  readonly button: ReactNode;
  /** Inline panel (rendered only while open); place it just above the table. */
  readonly panel: ReactNode;
  /** Right-click handler for a table's header row: opens a "Manage Columns" menu. */
  readonly onHeaderContextMenu: (e: ReactMouseEvent) => void;
}

/**
 * Column visibility and order for one table. Render `button` in the toolbar, `panel` above the
 * table, attach `onHeaderContextMenu` to the header row, and map `visibleIds` to the table's
 * header/cell/footer renderers so the user's order is honoured.
 *
 * Without a `TableColumnsProvider` (isolated tests) the defaults still apply in memory:
 * declaration order, everything visible except `defaultHidden` columns.
 */
export function useTableColumns(
  tableId: string,
  columns: readonly TableColumnDef[],
  lockEpoch = 0,
): TableColumnsController {
  const { t } = useI18n();
  const ctx = useContext(TableColumnsContext);
  const { openContextMenu } = useContextMenu();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const searchRef = useRef<HTMLInputElement | null>(null);
  const panelId = `${tableId}-columns-panel`;

  // A book lock closes the panel and drops any filter text.
  useEffect(() => {
    setOpen(false);
    setQuery("");
  }, [lockEpoch]);

  // Opening the panel moves focus to its filter, matching the Register column panel.
  useEffect(() => {
    if (open) {
      searchRef.current?.focus();
    }
  }, [open]);

  const saved = ctx?.layoutFor(tableId);
  const savedHidden = saved?.hidden;
  const savedOrder = saved?.order;

  const defaultHiddenIds = useMemo(
    () => columns.filter((col) => col.defaultHidden).map((col) => col.id),
    [columns],
  );

  // A saved entry is authoritative and always complete: every write below persists the full
  // effective set, so opting into one column never silently reveals a default-hidden one.
  const hiddenSet = useMemo(() => {
    const known = new Set(columns.map((col) => col.id));
    const ids = savedHidden ?? defaultHiddenIds;
    return new Set(ids.filter((id) => known.has(id)));
  }, [columns, defaultHiddenIds, savedHidden]);

  /**
   * Saved ids for columns this table is not rendering right now (e.g. Net worth `unallocated`
   * outside the timeframe that has one). They are invisible here but must survive every write.
   */
  const savedUnknownIds = useMemo(() => {
    const known = new Set(columns.map((col) => col.id));
    return (savedHidden ?? []).filter((id) => !known.has(id));
  }, [columns, savedHidden]);
  const savedUnknownOrder = useMemo(() => {
    const known = new Set(columns.map((col) => col.id));
    return (savedOrder ?? []).filter((id) => !known.has(id));
  }, [columns, savedOrder]);

  const hideableIds = useMemo(
    () => columns.filter((col) => !col.locked).map((col) => col.id),
    [columns],
  );

  /**
   * Hideable columns in the user's order; columns added since the last save keep declaration
   * order. Saved ids are de-duplicated so a hand-edited settings file cannot render one column
   * twice and push another out of its slot.
   */
  const orderedHideableIds = useMemo(() => {
    const known = new Set(hideableIds);
    const savedKnown: string[] = [];
    const savedSet = new Set<string>();
    for (const id of savedOrder ?? []) {
      if (known.has(id) && !savedSet.has(id)) {
        savedSet.add(id);
        savedKnown.push(id);
      }
    }
    return [...savedKnown, ...hideableIds.filter((id) => !savedSet.has(id))];
  }, [hideableIds, savedOrder]);

  /**
   * Full render order: locked columns stay pinned to their declared slot (the sticky row-name
   * column must stay first, actions last) and the hideable columns fill the slots between them.
   */
  const orderedIds = useMemo(() => {
    const out: string[] = columns.map((col) => col.id);
    const freeSlots: number[] = [];
    columns.forEach((col, index) => {
      if (!col.locked) {
        freeSlots.push(index);
      }
    });
    orderedHideableIds.forEach((id, position) => {
      const slot = freeSlots[position];
      if (slot !== undefined) {
        out[slot] = id;
      }
    });
    return out;
  }, [columns, orderedHideableIds]);

  const columnById = useMemo(
    () => new Map(columns.map((col) => [col.id, col] as const)),
    [columns],
  );

  const isVisible = useCallback(
    (colId: string) => columnById.get(colId)?.locked === true || !hiddenSet.has(colId),
    [columnById, hiddenSet],
  );

  const visibleIds = useMemo(
    () => orderedIds.filter((colId) => isVisible(colId)),
    [isVisible, orderedIds],
  );
  const visibleCount = visibleIds.length;

  const save = useCallback(
    (nextHidden: ReadonlySet<string>, nextOrder: readonly string[]) =>
      ctx?.saveLayout(
        tableId,
        [...nextHidden, ...savedUnknownIds],
        mergeSavedOrder(nextOrder, savedOrder ?? [], savedUnknownOrder),
      ),
    [ctx, savedOrder, savedUnknownIds, savedUnknownOrder, tableId],
  );

  const toggle = useCallback(
    (colId: string) => {
      const next = new Set(hiddenSet);
      if (next.has(colId)) {
        next.delete(colId);
      } else {
        next.add(colId);
      }
      save(next, orderedHideableIds);
    },
    [hiddenSet, orderedHideableIds, save],
  );

  const move = useCallback(
    (colId: string, delta: -1 | 1) => {
      const index = orderedHideableIds.indexOf(colId);
      const target = index + delta;
      if (index < 0 || target < 0 || target >= orderedHideableIds.length) {
        return;
      }
      const next = [...orderedHideableIds];
      const swapped = next[index] as string;
      next[index] = next[target] as string;
      next[target] = swapped;
      save(hiddenSet, next);
    },
    [hiddenSet, orderedHideableIds, save],
  );

  // "Show all" never opts into default-hidden columns; those stay an explicit per-column choice.
  const hasExtraHidden = useMemo(
    () => [...hiddenSet].some((id) => !defaultHiddenIds.includes(id)),
    [defaultHiddenIds, hiddenSet],
  );
  const showAll = useCallback(
    () => save(new Set(defaultHiddenIds), orderedHideableIds),
    [defaultHiddenIds, orderedHideableIds, save],
  );

  useEffect(() => {
    if (!open) {
      return;
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape") {
        return;
      }
      // Only own Escape while focus is in the panel or on its trigger, so a global Escape
      // (for example exiting full-sheet focus) still works everywhere else.
      const active = document.activeElement;
      if (!panelRef.current?.contains(active) && !buttonRef.current?.contains(active)) {
        return;
      }
      if (query.length > 0) {
        setQuery("");
        return;
      }
      setOpen(false);
      buttonRef.current?.focus();
    };
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (
        target &&
        !panelRef.current?.contains(target) &&
        !buttonRef.current?.contains(target)
      ) {
        setOpen(false);
      }
    };
    document.addEventListener("keydown", onKeyDown, true);
    document.addEventListener("pointerdown", onPointerDown, true);
    return () => {
      document.removeEventListener("keydown", onKeyDown, true);
      document.removeEventListener("pointerdown", onPointerDown, true);
    };
  }, [open, query]);

  const onHeaderContextMenu = useCallback(
    (e: ReactMouseEvent) => {
      openContextMenu(e, [
        {
          id: "manage-columns",
          label: t("table-columns-manage"),
          onSelect: () => setOpen(true),
        },
      ]);
    },
    [openContextMenu, t],
  );

  const listedColumns = useMemo(() => {
    const normalized = query.trim().toLocaleLowerCase();
    const withLabels = orderedIds
      .map((colId) => columnById.get(colId))
      .filter((col): col is TableColumnDef => Boolean(col));
    if (!normalized) {
      return withLabels;
    }
    return withLabels.filter((col) => col.label.toLocaleLowerCase().includes(normalized));
  }, [columnById, orderedIds, query]);

  const button = (
    <button
      ref={buttonRef}
      type="button"
      className="spreadsheet-action-btn"
      aria-expanded={open}
      aria-controls={open ? panelId : undefined}
      data-testid={`${tableId}-columns-btn`}
      onClick={() => setOpen((prev) => !prev)}
    >
      {t("register-columns-button")}
      {hiddenSet.size > 0 ? ` (${visibleCount}/${columns.length})` : ""}
    </button>
  );

  const panel = open ? (
    <div
      ref={panelRef}
      id={panelId}
      className="column-layout-panel"
      role="group"
      aria-label={t("register-columns-button")}
      data-testid={`${tableId}-columns-panel`}
    >
      <div className="col-layout-controls">
        <div className="col-layout-search-wrap">
          <input
            ref={searchRef}
            type="search"
            className="col-layout-search-input"
            value={query}
            placeholder={t("col-layout-search-placeholder")}
            aria-label={t("col-layout-search-placeholder")}
            data-testid={`${tableId}-columns-search`}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
        <div className="col-layout-presets">
          <span className="col-layout-visible-count mono-num">
            {t("col-layout-visible-count", { visible: visibleCount, total: columns.length })}
          </span>
          <button
            type="button"
            className="btn-sm col-layout-preset-btn"
            data-testid={`${tableId}-columns-show-all`}
            disabled={!hasExtraHidden}
            onClick={showAll}
          >
            {t("col-layout-preset-all")}
          </button>
          <button
            type="button"
            className="btn-sm btn-subtle"
            onClick={() => {
              setOpen(false);
              buttonRef.current?.focus();
            }}
          >
            {t("settings-close")}
          </button>
        </div>
      </div>
      <div className="column-layout-list">
        {listedColumns.length === 0 ? (
          <div className="col-layout-empty" data-testid={`${tableId}-columns-no-matches`}>
            {t("col-layout-no-matches")}
          </div>
        ) : (
          listedColumns.map((col) => {
            const position = orderedHideableIds.indexOf(col.id);
            const canMoveLeft = !col.locked && position > 0;
            const canMoveRight =
              !col.locked && position >= 0 && position < orderedHideableIds.length - 1;
            return (
              <div key={col.id} className="column-layout-item">
                <label className="checkbox-field checkbox-field--center">
                  <input
                    type="checkbox"
                    checked={isVisible(col.id)}
                    disabled={col.locked}
                    data-testid={`${tableId}-col-toggle-${col.id}`}
                    onChange={() => toggle(col.id)}
                  />
                  <span>{col.label}</span>
                </label>
                {!col.locked && (
                  <div className="btn-row">
                    <button
                      type="button"
                      className="btn-sm"
                      aria-label={`${col.label} ${t("register-columns-move-left")}`}
                      data-testid={`${tableId}-col-move-left-${col.id}`}
                      disabled={!canMoveLeft}
                      onClick={() => move(col.id, -1)}
                    >
                      {t("register-columns-move-left")}
                    </button>
                    <button
                      type="button"
                      className="btn-sm"
                      aria-label={`${col.label} ${t("register-columns-move-right")}`}
                      data-testid={`${tableId}-col-move-right-${col.id}`}
                      disabled={!canMoveRight}
                      onClick={() => move(col.id, 1)}
                    >
                      {t("register-columns-move-right")}
                    </button>
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  ) : null;

  return {
    isVisible,
    visibleCount,
    visibleIds,
    orderedIds,
    button,
    panel,
    onHeaderContextMenu,
  };
}
