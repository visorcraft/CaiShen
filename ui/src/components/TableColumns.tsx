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
  type ReactNode,
} from "react";
import { useI18n } from "@/i18n/I18nProvider";
import type { RegisterLayoutDto } from "@/ipc/types";

/**
 * Per-table column show/hide.
 *
 * State lives in `DeviceSettings.register_layouts` under `cols:<tableId>` so it persists per
 * device, shares the existing debounced save path, and is cleared by
 * Settings -> "Reset view & layout defaults" with no extra plumbing.
 */
const LAYOUT_KEY_PREFIX = "cols:";

export interface TableColumnDef {
  readonly id: string;
  readonly label: string;
  /** Structural column (row name, actions): always rendered and never listed in the menu. */
  readonly locked?: boolean;
  /** Hidden until the user opts in (secret-backed columns). */
  readonly defaultHidden?: boolean;
}

interface TableColumnsContextValue {
  readonly hiddenFor: (tableId: string) => readonly string[] | undefined;
  readonly saveHidden: (tableId: string, hidden: readonly string[]) => void;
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
      hiddenFor: (tableId) => registerLayouts[`${LAYOUT_KEY_PREFIX}${tableId}`]?.hidden,
      saveHidden: (tableId, hidden) =>
        onSaveRegisterLayout(`${LAYOUT_KEY_PREFIX}${tableId}`, {
          order: [],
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
 * Number of visible columns before a table's first total column, i.e. the colSpan for the
 * totals-row label cell. Falls back to 1 when that column is hidden.
 */
export function leadingSpan(visibleIds: readonly string[], firstTotalColId: string): number {
  return Math.max(1, visibleIds.indexOf(firstTotalColId));
}

export interface TableColumnsController {
  /** True when the column should render. Locked columns are always visible. */
  readonly isVisible: (colId: string) => boolean;
  /** Number of rendered columns, including locked ones (for colSpan). */
  readonly visibleCount: number;
  /** Rendered column ids in declaration order. */
  readonly visibleIds: readonly string[];
  /** Trigger button; place it in the table toolbar. */
  readonly button: ReactNode;
  /** Inline panel (rendered only while open); place it just above the table. */
  readonly panel: ReactNode;
}

/**
 * Column visibility for one table. Render `button` in the toolbar and `panel` above the table,
 * then gate each header/cell pair with `isVisible(id)`.
 *
 * Without a `TableColumnsProvider` (isolated tests, storybook-style renders) visibility still
 * works in memory for the session: everything is visible except `defaultHidden` columns.
 */
export function useTableColumns(
  tableId: string,
  columns: readonly TableColumnDef[],
  lockEpoch = 0,
): TableColumnsController {
  const { t } = useI18n();
  const ctx = useContext(TableColumnsContext);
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

  const defaultHiddenIds = useMemo(
    () => columns.filter((col) => col.defaultHidden).map((col) => col.id),
    [columns],
  );

  // A saved entry is authoritative and always complete: every write below persists the full
  // effective set, so opting into one column never silently reveals a default-hidden one.
  const persisted = ctx?.hiddenFor(tableId);
  const hiddenSet = useMemo(() => {
    const known = new Set(columns.map((col) => col.id));
    const ids = persisted ?? defaultHiddenIds;
    return new Set(ids.filter((id) => known.has(id)));
  }, [columns, defaultHiddenIds, persisted]);

  /**
   * Saved ids for columns this table is not rendering right now (e.g. Net worth `unallocated`
   * outside the timeframe that has one). They are invisible here but must survive every write.
   */
  const savedUnknownIds = useMemo(() => {
    const known = new Set(columns.map((col) => col.id));
    return (persisted ?? []).filter((id) => !known.has(id));
  }, [columns, persisted]);

  const hideable = useMemo(() => columns.filter((col) => !col.locked), [columns]);
  const columnById = useMemo(
    () => new Map(columns.map((col) => [col.id, col] as const)),
    [columns],
  );

  const isVisible = useCallback(
    (colId: string) => columnById.get(colId)?.locked === true || !hiddenSet.has(colId),
    [columnById, hiddenSet],
  );

  const visibleIds = useMemo(
    () => columns.filter((col) => isVisible(col.id)).map((col) => col.id),
    [columns, isVisible],
  );
  const visibleCount = visibleIds.length;

  const save = useCallback(
    (next: ReadonlySet<string>) => ctx?.saveHidden(tableId, [...next, ...savedUnknownIds]),
    [ctx, savedUnknownIds, tableId],
  );

  const toggle = useCallback(
    (colId: string) => {
      const next = new Set(hiddenSet);
      if (next.has(colId)) {
        next.delete(colId);
      } else {
        next.add(colId);
      }
      save(next);
    },
    [hiddenSet, save],
  );

  // "Show all" never opts into secret-backed columns; those stay an explicit per-column choice.
  const hasExtraHidden = useMemo(
    () => [...hiddenSet].some((id) => !defaultHiddenIds.includes(id)),
    [defaultHiddenIds, hiddenSet],
  );
  const showAll = useCallback(() => save(new Set(defaultHiddenIds)), [defaultHiddenIds, save]);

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

  const filtered = useMemo(() => {
    const normalized = query.trim().toLocaleLowerCase();
    if (!normalized) {
      return hideable;
    }
    return hideable.filter((col) => col.label.toLocaleLowerCase().includes(normalized));
  }, [hideable, query]);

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
        {filtered.length === 0 ? (
          <div className="col-layout-empty" data-testid={`${tableId}-columns-no-matches`}>
            {t("col-layout-no-matches")}
          </div>
        ) : (
          filtered.map((col) => (
            <div key={col.id} className="column-layout-item">
              <label className="checkbox-field checkbox-field--center">
                <input
                  type="checkbox"
                  checked={isVisible(col.id)}
                  data-testid={`${tableId}-col-toggle-${col.id}`}
                  onChange={() => toggle(col.id)}
                />
                <span>{col.label}</span>
              </label>
            </div>
          ))
        )}
      </div>
    </div>
  ) : null;

  return {
    isVisible,
    visibleCount,
    visibleIds,
    button,
    panel,
  };
}
