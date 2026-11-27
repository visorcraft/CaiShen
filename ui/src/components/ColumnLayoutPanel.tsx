import { memo, useEffect, useLayoutEffect, useRef } from "react";
import { useI18n } from "@/i18n/I18nProvider";
import type { StaticMessageId } from "@/i18n/keys";
import type { RegisterLayoutDto } from "@/ipc/types";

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
}

export const ColumnLayoutPanel = memo(function ColumnLayoutPanel({
  layout,
  columnById,
  onReset,
  onClose,
  onToggleVisibility,
  onResize,
  onMove,
}: ColumnLayoutPanelProps) {
  const { t } = useI18n();
  const panelRef = useRef<HTMLDivElement | null>(null);
  const onCloseRef = useRef(onClose);

  useLayoutEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        const panel = panelRef.current;
        if (panel && panel.contains(document.activeElement)) {
          e.preventDefault();
          e.stopPropagation();
          onCloseRef.current();
        }
      }
    };
    document.addEventListener("keydown", handleKeyDown, true);
    return () => {
      document.removeEventListener("keydown", handleKeyDown, true);
    };
  }, []);

  return (
    <div
      ref={panelRef}
      className="column-layout-panel"
      role="region"
      aria-label={t("register-columns-title")}
      data-testid="column-layout-panel"
    >
      <div className="modal-header">
        <strong>{t("register-columns-title")}</strong>
        <div className="btn-row">
          <button type="button" className="btn-sm" onClick={onReset}>
            {t("register-columns-reset")}
          </button>
          <button type="button" className="btn-sm btn-subtle" onClick={onClose}>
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
        })}
      </div>
    </div>
  );
});
