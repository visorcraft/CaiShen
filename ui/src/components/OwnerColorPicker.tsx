// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { memo, useRef, type KeyboardEvent } from "react";
import { useI18n } from "@/i18n/I18nProvider";
import type { StaticMessageId } from "@/i18n/keys";
import { OWNER_COLOR_SWATCHES } from "@/themes/themes";

export { OWNER_COLOR_SWATCHES };

export const DEFAULT_OWNER_COLOR = OWNER_COLOR_SWATCHES[0] ?? "#2D7FF9";

const PERSON_COLOR_LABELS: Readonly<Record<string, StaticMessageId>> = {
  "#2D7FF9": "person-color-blue",
  "#00A878": "person-color-emerald",
  "#A855F7": "person-color-purple",
  "#E07A2F": "person-color-amber",
  "#E11D48": "person-color-rose",
  "#14B8A6": "person-color-teal",
  "#6366F1": "person-color-indigo",
  "#F97316": "person-color-orange",
  "#0EA5E9": "person-color-sky",
  "#CA8A04": "person-color-gold",
};

export interface OwnerColorPickerProps {
  value: string;
  onChange: (nextColor: string) => void;
  disabled?: boolean;
  /** Optional visible label above the swatch row. Omit when parent already renders its own label. */
  label?: string;
  /** Shows the localized name of the currently selected color above the swatches. */
  showSelectedName?: boolean;
  /** Shows the live owner chip preview row beneath the swatches. */
  showPreview?: boolean;
  /** Display name rendered inside the live owner chip preview. */
  previewName?: string;
  /** Extra CSS class applied to the swatch radiogroup container. */
  swatchesClassName?: string;
  swatchesTestId?: string;
  selectedNameTestId?: string;
  previewTestId?: string;
}

export const OwnerColorPicker = memo(function OwnerColorPicker({
  value,
  onChange,
  disabled = false,
  label,
  showSelectedName = true,
  showPreview = false,
  previewName,
  swatchesClassName,
  swatchesTestId,
  selectedNameTestId,
  previewTestId,
}: OwnerColorPickerProps) {
  const { t } = useI18n();
  const swatchRowRef = useRef<HTMLDivElement | null>(null);

  const colorNameFor = (swatch: string): string => {
    const key = PERSON_COLOR_LABELS[swatch];
    return key ? t(key) : swatch;
  };

  const selectedSwatchIndex = OWNER_COLOR_SWATCHES.indexOf(value);
  const selectedColorName = colorNameFor(value);

  const handleSwatchKeyDown = (index: number, e: KeyboardEvent<HTMLButtonElement>) => {
    if (disabled) return;
    const total = OWNER_COLOR_SWATCHES.length;
    let nextIndex: number | null = null;
    if (e.key === "ArrowRight" || e.key === "ArrowDown") {
      nextIndex = (index + 1) % total;
    } else if (e.key === "ArrowLeft" || e.key === "ArrowUp") {
      nextIndex = (index - 1 + total) % total;
    } else if (e.key === "Home") {
      nextIndex = 0;
    } else if (e.key === "End") {
      nextIndex = total - 1;
    }
    if (nextIndex === null) {
      return;
    }
    e.preventDefault();
    const nextColor = OWNER_COLOR_SWATCHES[nextIndex];
    if (nextColor) {
      onChange(nextColor);
    }
    const buttons =
      swatchRowRef.current?.querySelectorAll<HTMLButtonElement>(".owner-color-swatch");
    buttons?.[nextIndex]?.focus();
  };

  return (
    <>
      {label && <span className="field-label">{label}</span>}
      {showSelectedName && (
        <span className="field-hint" data-testid={selectedNameTestId}>
          {selectedColorName}
        </span>
      )}
      <div
        ref={swatchRowRef}
        className={
          swatchesClassName ? `owner-color-swatches ${swatchesClassName}` : "owner-color-swatches"
        }
        role="radiogroup"
        aria-label={t("person-color-presets-aria")}
        data-testid={swatchesTestId}
      >
        {OWNER_COLOR_SWATCHES.map((swatch, index) => {
          const isSelected = value === swatch;
          const isTabStop = isSelected || (selectedSwatchIndex === -1 && index === 0);
          const colorName = colorNameFor(swatch);
          return (
            <button
              key={swatch}
              type="button"
              role="radio"
              aria-checked={isSelected}
              aria-label={colorName}
              title={colorName}
              data-swatch={swatch}
              data-color-name={colorName}
              tabIndex={isTabStop ? 0 : -1}
              disabled={disabled}
              className={
                isSelected
                  ? "owner-color-swatch owner-color-swatch--selected"
                  : "owner-color-swatch"
              }
              style={{ background: swatch }}
              onClick={() => onChange(swatch)}
              onKeyDown={(e) => handleSwatchKeyDown(index, e)}
            >
              {isSelected && (
                <svg
                  className="owner-color-swatch-check"
                  viewBox="0 0 16 16"
                  width="14"
                  height="14"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.4"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <polyline points="3.5 8.5 6.5 11.5 12.5 5" />
                </svg>
              )}
            </button>
          );
        })}
      </div>
      {showPreview && (
        <div className="person-chip-preview-row">
          <span className="person-chip-preview-label">
            {t("person-chip-preview-label")}
          </span>
          <span
            className="chip person-chip person-chip-preview"
            data-testid={previewTestId}
          >
            <span
              className="owner-dot person-chip-dot"
              style={{ background: value }}
              aria-hidden="true"
            />
            <span>{previewName || t("person-chip-preview-placeholder")}</span>
          </span>
        </div>
      )}
    </>
  );
});
