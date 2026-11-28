import { memo } from "react";
import { useI18n } from "@/i18n/I18nProvider";
import type { PersonDto } from "@/ipc/types";

export interface AdditionalOwnersPickerProps {
  label: string;
  people: readonly PersonDto[];
  primaryOwnerId: number;
  selectedIds: readonly number[];
  disabled?: boolean;
  onToggle: (personId: number) => void;
}

/**
 * Shared multi-select additional-owners checkbox group with owner color dots.
 * Renders nothing when fewer than two active people exist.
 */
export const AdditionalOwnersPicker = memo(function AdditionalOwnersPicker({
  label,
  people,
  primaryOwnerId,
  selectedIds,
  disabled = false,
  onToggle,
}: AdditionalOwnersPickerProps) {
  const { t } = useI18n();
  const candidates = people.filter((p) => p.id !== primaryOwnerId);
  if (candidates.length === 0) {
    return null;
  }

  const selectedCount = candidates.filter((p) => selectedIds.includes(p.id)).length;

  return (
    <div className="field" role="group" aria-label={label}>
      <div className="additional-owners-header">
        <span className="field-label">{label}</span>
        {selectedCount > 0 && (
          <span
            className="additional-owners-count"
            data-testid="additional-owners-selected-count"
            aria-live="polite"
          >
            {t("additional-owners-selected-count", { count: selectedCount })}
          </span>
        )}
      </div>
      <div className="chip-group additional-owners-chips">
        {candidates.map((p) => {
          const isChecked = selectedIds.includes(p.id);
          return (
            <label
              key={p.id}
              className={
                isChecked
                  ? "additional-owner-chip additional-owner-chip--selected"
                  : "additional-owner-chip"
              }
              data-testid={`additional-owner-chip-${p.id}`}
            >
              <input
                type="checkbox"
                checked={isChecked}
                disabled={disabled}
                onChange={() => onToggle(p.id)}
              />
              {p.color && (
                <span
                  className="owner-dot"
                  style={{ background: p.color }}
                  aria-hidden="true"
                />
              )}
              <span>{p.preferred_name}</span>
            </label>
          );
        })}
      </div>
    </div>
  );
});
