import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useI18n } from "@/i18n/I18nProvider";
import type { StaticMessageId } from "@/i18n/keys";
import type { RegisterLayoutDto } from "@/ipc/types";
import { useConfirmDialog } from "./ConfirmDialog";

export type ColumnLayoutPreset = "compact" | "reconciliation" | "all";

export interface ColumnLayoutColumnMeta {
  readonly id: string;
  readonly labelKey?: StaticMessageId;
  readonly customLabel?: string;
  readonly defaultWidth: number;
  readonly frozen?: boolean;
}

export interface ColumnLayoutPanelProps {
  layout: RegisterLayoutDto;
  columnById: ReadonlyMap<string, ColumnLayoutColumnMeta>;
  onReset: () => void;
  onClose: () => void;
  onToggleVisibility: (colId: string) => void;
  onResize: (colId: string, nextWidth: number) => void;
  onMove: (colId: string, delta: -1 | 1) => void;
  onApplyPreset?: (preset: ColumnLayoutPreset) => void;
}

export const ColumnLayoutPanel = memo(function ColumnLayoutPanel({
  layout,
  columnById,
  onReset,
  onClose,
  onToggleVisibility,
  onResize,
  onMove,
  onApplyPreset,
}: ColumnLayoutPanelProps) {
  const { t } = useI18n();
  const { confirm } = useConfirmDialog();
  const panelRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const onCloseRef = useRef(onClose);
  const mountedRef = useRef(true);
  const confirmOpenRef = useRef(false);
  const [searchQuery, setSearchQuery] = useState("");
  const searchQueryRef = useRef(searchQuery);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useLayoutEffect(() => {
    searchInputRef.current?.focus();
  }, []);

  useLayoutEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useLayoutEffect(() => {
    searchQueryRef.current = searchQuery;
  }, [searchQuery]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (confirmOpenRef.current) {
          return;
        }
        const panel = panelRef.current;
        if (panel && panel.contains(document.activeElement)) {
          e.preventDefault();
          e.stopPropagation();
          if (searchQueryRef.current.length > 0) {
            setSearchQuery("");
          } else {
            onCloseRef.current();
          }
        }
      }
    };
    document.addEventListener("keydown", handleKeyDown, true);
    return () => {
      document.removeEventListener("keydown", handleKeyDown, true);
    };
  }, []);

  const hiddenSet = useMemo(() => new Set(layout.hidden), [layout.hidden]);

  const orderedEntries = useMemo(() => {
    const entries: Array<{ colId: string; index: number; col: ColumnLayoutColumnMeta; label: string }> = [];
    for (let index = 0; index < layout.order.length; index++) {
      const colId = layout.order[index]!;
      const col = columnById.get(colId);
      if (!col) {
        continue;
      }
      const label = col.labelKey ? t(col.labelKey) : (col.customLabel ?? col.id);
      entries.push({ colId, index, col, label });
    }
    return entries;
  }, [layout.order, columnById, t]);

  const totalCount = orderedEntries.length;
  const visibleCount = useMemo(
    () => orderedEntries.filter((entry) => entry.col.frozen || !hiddenSet.has(entry.colId)).length,
    [orderedEntries, hiddenSet],
  );

  const normalizedQuery = searchQuery.trim().toLocaleLowerCase();
  const filteredEntries = useMemo(() => {
    if (!normalizedQuery) {
      return orderedEntries;
    }
    return orderedEntries.filter((entry) =>
      entry.label.toLocaleLowerCase().includes(normalizedQuery),
    );
  }, [orderedEntries, normalizedQuery]);

  return (
    <div
      ref={panelRef}
      className="column-layout-panel"
      role="region"
      aria-label={t("register-columns-title")}
      data-testid="column-layout-panel"
    >
      <div className="modal-header">
        <div className="col-layout-header-title">
          <strong>{t("register-columns-title")}</strong>
          <span
            className="col-layout-visible-count mono-num"
            data-testid="col-layout-visible-count"
          >
            {t("col-layout-visible-count", { visible: visibleCount, total: totalCount })}
          </span>
        </div>
        <div className="btn-row">
          <button
            type="button"
            className="btn-sm"
            onClick={() => {
              if (confirmOpenRef.current) {
                return;
              }
              confirmOpenRef.current = true;
              void (async () => {
                try {
                  const ok = await confirm({
                    title: t("confirm-reset-layout-title"),
                    message: t("confirm-reset-layout-prompt"),
                    confirmLabel: t("register-columns-reset"),
                    danger: true,
                    respectDeleteSetting: false,
                  });
                  if (ok && mountedRef.current) {
                    onReset();
                  }
                } finally {
                  confirmOpenRef.current = false;
                }
              })();
            }}
          >
            {t("register-columns-reset")}
          </button>
          <button type="button" className="btn-sm btn-subtle" onClick={onClose}>
            {t("settings-close")}
          </button>
        </div>
      </div>

      <div className="col-layout-controls">
        <div className="col-layout-search-wrap">
          <input
            ref={searchInputRef}
            type="text"
            className="col-layout-search-input"
            data-testid="col-layout-search"
            placeholder={t("col-layout-search-placeholder")}
            aria-label={t("col-layout-search-placeholder")}
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
          />
          {searchQuery.length > 0 && (
            <button
              type="button"
              className="col-layout-search-clear"
              data-testid="col-layout-search-clear"
              aria-label={t("register-filter-clear")}
              onClick={() => {
                setSearchQuery("");
                searchInputRef.current?.focus();
              }}
            >
              ×
            </button>
          )}
        </div>

        {onApplyPreset && (
          <div className="col-layout-presets" role="group" aria-label={t("col-layout-presets-label")}>
            <span className="col-layout-presets-label">{t("col-layout-presets-label")}</span>
            <button
              type="button"
              className="btn-sm col-layout-preset-btn"
              data-testid="col-preset-compact"
              onClick={() => onApplyPreset("compact")}
            >
              {t("col-layout-preset-compact")}
            </button>
            <button
              type="button"
              className="btn-sm col-layout-preset-btn"
              data-testid="col-preset-reconciliation"
              onClick={() => onApplyPreset("reconciliation")}
            >
              {t("col-layout-preset-reconciliation")}
            </button>
            <button
              type="button"
              className="btn-sm col-layout-preset-btn"
              data-testid="col-preset-all"
              onClick={() => onApplyPreset("all")}
            >
              {t("col-layout-preset-all")}
            </button>
          </div>
        )}
      </div>

      <div className="column-layout-list">
        {filteredEntries.length === 0 ? (
          <div className="col-layout-empty" data-testid="col-layout-no-matches">
            {t("col-layout-no-matches")}
          </div>
        ) : (
          filteredEntries.map(({ colId, index, col, label: colLabel }) => {
            const isHidden = hiddenSet.has(colId);
            const width = layout.widths[colId] ?? col.defaultWidth;
            const hasCustomWidth = width !== col.defaultWidth;
            return (
              <div key={colId} className="column-layout-item">
                <label className="checkbox-field checkbox-field--center">
                  <input
                    type="checkbox"
                    checked={!isHidden}
                    disabled={col.frozen}
                    onChange={() => onToggleVisibility(colId)}
                  />
                  <span>{colLabel}</span>
                </label>
                <div className="btn-row">
                  <label className="column-width-control">
                    <span>{t("register-columns-width")}</span>
                    <input
                      type="number"
                      className="column-width-input mono-num"
                      aria-label={`${colLabel} ${t("register-columns-width")}`}
                      min={70}
                      max={600}
                      step={10}
                      value={width}
                      onChange={(e) => onResize(colId, Number(e.target.value))}
                    />
                  </label>
                  {hasCustomWidth && (
                    <button
                      type="button"
                      className="btn-sm btn-subtle col-layout-width-reset"
                      data-testid={`col-width-reset-${colId}`}
                      aria-label={`${colLabel} ${t("col-layout-reset-width")}`}
                      title={t("col-layout-reset-width")}
                      onClick={() => onResize(colId, col.defaultWidth)}
                    >
                      {t("col-layout-reset-width")}
                    </button>
                  )}
                  {!col.frozen && (
                    <>
                      <button
                        type="button"
                        className="btn-sm"
                        aria-label={`${colLabel} ${t("register-columns-move-left")}`}
                        disabled={index <= 1}
                        onClick={() => onMove(colId, -1)}
                      >
                        {t("register-columns-move-left")}
                      </button>
                      <button
                        type="button"
                        className="btn-sm"
                        aria-label={`${colLabel} ${t("register-columns-move-right")}`}
                        disabled={index >= layout.order.length - 1}
                        onClick={() => onMove(colId, 1)}
                      >
                        {t("register-columns-move-right")}
                      </button>
                    </>
                  )}
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
});
