import { memo } from "react";
import { useI18n } from "@/i18n/I18nProvider";

export type ViewMode = "boxes" | "spreadsheet";

export interface ViewModeToggleProps {
  mode: ViewMode;
  onChange: (next: ViewMode) => void;
  ariaLabel?: string;
  testId?: string;
  disabled?: boolean;
}

/**
 * Compact segmented pill matching `.status-filter-bar` height & styling
 * for 1-click flipping between default "Boxes" and dense "Spreadsheet" modes.
 */
export const ViewModeToggle = memo(function ViewModeToggle({
  mode,
  onChange,
  ariaLabel,
  testId,
  disabled = false,
}: ViewModeToggleProps) {
  const { t } = useI18n();
  const baseTestId = testId ?? "view-mode-toggle";
  const resolvedAria = ariaLabel ?? t("view-mode-label");

  const options: readonly { readonly id: ViewMode; readonly label: string }[] = [
    { id: "boxes", label: t("view-mode-boxes") },
    { id: "spreadsheet", label: t("view-mode-spreadsheet") },
  ];

  return (
    <div
      className="view-mode-toggle"
      role="group"
      aria-label={resolvedAria}
      data-testid={baseTestId}
      data-view-mode={mode}
    >
      {options.map((opt) => {
        const active = mode === opt.id;
        return (
          <button
            key={opt.id}
            type="button"
            className={
              active
                ? "view-mode-btn view-mode-btn--active"
                : "view-mode-btn"
            }
            aria-pressed={active}
            disabled={disabled}
            data-view-mode-option={opt.id}
            data-testid={`${baseTestId}-${opt.id}`}
            onClick={() => {
              if (mode !== opt.id) {
                onChange(opt.id);
              }
            }}
          >
            {opt.id === "boxes" ? (
              <svg
                className="view-mode-icon"
                width="12"
                height="12"
                viewBox="0 0 12 12"
                aria-hidden="true"
              >
                <rect x="1" y="1" width="4.2" height="4.2" rx="1" fill="currentColor" />
                <rect x="6.8" y="1" width="4.2" height="4.2" rx="1" fill="currentColor" />
                <rect x="1" y="6.8" width="4.2" height="4.2" rx="1" fill="currentColor" />
                <rect x="6.8" y="6.8" width="4.2" height="4.2" rx="1" fill="currentColor" />
              </svg>
            ) : (
              <svg
                className="view-mode-icon"
                width="12"
                height="12"
                viewBox="0 0 12 12"
                aria-hidden="true"
              >
                <rect x="1" y="1.5" width="10" height="2" rx="0.5" fill="currentColor" />
                <rect x="1" y="5" width="10" height="1.5" rx="0.5" fill="currentColor" />
                <rect x="1" y="8" width="10" height="1.5" rx="0.5" fill="currentColor" />
              </svg>
            )}
            <span>{opt.label}</span>
          </button>
        );
      })}
    </div>
  );
});
