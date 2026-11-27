import { memo } from "react";
import type { PersonDto } from "@/ipc/types";

export interface PersonFilterBarProps {
  people: readonly PersonDto[];
  selectedPersonId: number | null;
  allLabel: string;
  ariaLabel: string;
  onSelectPerson: (personId: number | null) => void;
  /** Clicking the already-selected person chip clears the filter back to All. */
  toggleOffOnReselect?: boolean;
  testId?: string;
  /** Optional `data-*` chip attribute preserved for existing selectors. */
  chipDataAttr?: "person" | "nw-person";
}

export const PersonFilterBar = memo(function PersonFilterBar({
  people,
  selectedPersonId,
  allLabel,
  ariaLabel,
  onSelectPerson,
  toggleOffOnReselect = false,
  testId,
  chipDataAttr,
}: PersonFilterBarProps) {
  return (
    <div className="chip-group" role="group" aria-label={ariaLabel} data-testid={testId}>
      <button
        type="button"
        className={selectedPersonId === null ? "chip chip--active" : "chip"}
        aria-pressed={selectedPersonId === null}
        onClick={() => onSelectPerson(null)}
      >
        {allLabel}
      </button>
      {people.map((person) => {
        const isSelected = selectedPersonId === person.id;
        const dataAttrs =
          chipDataAttr === "person"
            ? { "data-person-chip": person.id }
            : chipDataAttr === "nw-person"
              ? { "data-nw-person-chip": person.id }
              : {};

        return (
          <button
            key={person.id}
            type="button"
            className={isSelected ? "chip chip--active" : "chip"}
            aria-pressed={isSelected}
            {...dataAttrs}
            onClick={() =>
              onSelectPerson(toggleOffOnReselect && isSelected ? null : person.id)
            }
          >
            <span
              className="owner-dot"
              style={{ background: person.color }}
              aria-hidden="true"
            />
            <span>{person.preferred_name}</span>
          </button>
        );
      })}
    </div>
  );
});
