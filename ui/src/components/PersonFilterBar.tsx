import { memo, useState, type MouseEvent as ReactMouseEvent } from "react";
import { useOptionalI18n } from "@/i18n/I18nProvider";
import type { PersonDto } from "@/ipc/types";

export interface PersonFilterBarProps {
  people: readonly PersonDto[];
  selectedPersonId: number | null;
  allLabel: string;
  ariaLabel: string;
  onPersonContextMenu?: (e: ReactMouseEvent<HTMLButtonElement>, person: PersonDto) => void;
  onSelectPerson: (personId: number | null) => void;
  /** Clicking the already-selected person chip clears the filter back to All. */
  toggleOffOnReselect?: boolean;
  testId?: string;
  /** Optional `data-*` chip attribute preserved for existing selectors. */
  chipDataAttr?: "person" | "nw-person";
  /** Optional total item count badge rendered on the "All / Everyone" chip. */
  totalCount?: number;
  /** Optional per-person item count badges rendered inside each person chip. */
  countsByPersonId?: ReadonlyMap<number, number> | Readonly<Record<number, number>>;
}

export function getPersonCount(
  countsByPersonId: PersonFilterBarProps["countsByPersonId"],
  personId: number,
): number | undefined {
  if (countsByPersonId == null) {
    return undefined;
  }
  if (countsByPersonId instanceof Map) {
    return countsByPersonId.get(personId) ?? 0;
  }
  const mapLike = countsByPersonId as ReadonlyMap<number, number>;
  if (typeof mapLike.get === "function") {
    return mapLike.get(personId) ?? 0;
  }
  const record = countsByPersonId as Readonly<Record<number, number>>;
  const val = record[personId];
  return typeof val === "number" ? val : 0;
}

function EmptyPeopleToggle({
  count,
  expanded,
  onToggle,
}: {
  count: number;
  expanded: boolean;
  onToggle: () => void;
}) {
  const i18n = useOptionalI18n();
  const label = i18n
    ? expanded
      ? i18n.t("person-filter-hide-empty")
      : i18n.t("person-filter-show-empty", { count })
    : expanded
      ? "Hide empty"
      : `+${count} with 0`;
  return (
    <button
      type="button"
      className="chip person-filter-toggle-empty"
      data-testid="person-filter-toggle-empty"
      aria-expanded={expanded}
      onClick={onToggle}
    >
      {label}
    </button>
  );
}

export const PersonFilterBar = memo(function PersonFilterBar({
  people,
  selectedPersonId,
  allLabel,
  ariaLabel,
  onSelectPerson,
  onPersonContextMenu,
  toggleOffOnReselect = false,
  testId,
  chipDataAttr,
  totalCount,
  countsByPersonId,
}: PersonFilterBarProps) {
  const i18n = useOptionalI18n();
  const formatInt = (n: number) => (i18n ? i18n.formatInt(n) : new Intl.NumberFormat().format(n));
  const [showEmpty, setShowEmpty] = useState(false);
  const emptyCount = countsByPersonId && people.length > 5
    ? people.filter((person) => person.id !== selectedPersonId &&
        getPersonCount(countsByPersonId, person.id) === 0).length
    : 0;
  const isAllSelected = selectedPersonId === null;

  return (
    <div className="chip-group" role="group" aria-label={ariaLabel} data-testid={testId}>
      <button
        type="button"
        className={
          isAllSelected
            ? "chip person-chip chip--active person-chip--active"
            : "chip person-chip"
        }
        aria-pressed={isAllSelected}
        title={totalCount !== undefined ? `${allLabel} (${formatInt(totalCount)})` : undefined}
        onClick={() => onSelectPerson(null)}
      >
        <span>{allLabel}</span>
        {totalCount !== undefined && (
          <span
            className="person-chip-count mono-num"
            data-testid="person-chip-count-all"
            aria-hidden="true"
          >
            {formatInt(totalCount)}
          </span>
        )}
      </button>
      {people.map((person) => {
        const isSelected = selectedPersonId === person.id;
        const count = getPersonCount(countsByPersonId, person.id);
        const isZero = count === 0;
        if (emptyCount > 0 && !showEmpty && isZero && !isSelected) {
          return null;
        }
        const dataAttrs =
          chipDataAttr === "person"
            ? { "data-person-chip": person.id }
            : chipDataAttr === "nw-person"
              ? { "data-nw-person-chip": person.id }
              : {};
        const chipClassName = [
          "chip",
          "person-chip",
          isSelected ? "chip--active person-chip--active" : "",
          isZero ? "person-chip--zero" : "",
        ]
          .filter(Boolean)
          .join(" ");

        return (
          <button
            key={person.id}
            type="button"
            className={chipClassName}
            aria-pressed={isSelected}
            title={count !== undefined ? `${person.preferred_name} (${formatInt(count)})` : undefined}
            {...dataAttrs}
            aria-haspopup={onPersonContextMenu ? "menu" : undefined}
            onContextMenu={onPersonContextMenu ? (e) => onPersonContextMenu(e, person) : undefined}
            onKeyDown={onPersonContextMenu ? (e) => {
              if (e.key === "ContextMenu" || (e.shiftKey && e.key === "F10")) {
                const { left, bottom } = e.currentTarget.getBoundingClientRect();
                e.currentTarget.dispatchEvent(new MouseEvent("contextmenu", {
                  bubbles: true,
                  cancelable: true,
                  clientX: left,
                  clientY: bottom,
                }));
                e.preventDefault();
              }
            } : undefined}
            onClick={() =>
              onSelectPerson(toggleOffOnReselect && isSelected ? null : person.id)
            }
          >
            <span
              className="owner-dot person-chip-dot"
              style={{ background: person.color }}
              aria-hidden="true"
            />
            <span>{person.preferred_name}</span>
            {count !== undefined && (
              <span
                className="person-chip-count mono-num"
                data-testid={`person-chip-count-${person.id}`}
                aria-hidden="true"
              >
                {formatInt(count)}
              </span>
            )}
          </button>
        );
      })}
      {emptyCount > 0 && (
        <EmptyPeopleToggle
          count={emptyCount}
          expanded={showEmpty}
          onToggle={() => setShowEmpty((prev) => !prev)}
        />
      )}
    </div>
  );
});
