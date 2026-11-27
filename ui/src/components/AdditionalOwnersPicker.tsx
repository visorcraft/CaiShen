import { memo } from "react";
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
  const candidates = people.filter((p) => p.id !== primaryOwnerId);
  if (candidates.length === 0) {
    return null;
  }

  return (
    <div className="field" role="group" aria-label={label}>
      <span className="field-label">{label}</span>
      <div className="chip-group">
        {candidates.map((p) => (
          <label key={p.id} className="checkbox-field checkbox-field--center">
            <input
              type="checkbox"
              checked={selectedIds.includes(p.id)}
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
        ))}
      </div>
    </div>
  );
});
