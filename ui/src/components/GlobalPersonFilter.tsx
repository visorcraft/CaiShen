// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { useGlobalPersonFilter } from "@/hooks/useGlobalPersonFilter";
import { useI18n } from "@/i18n/I18nProvider";
import type { PersonDto } from "@/ipc/types";
import { useContextMenu } from "./ContextMenu";
import { ChevronIcon } from "./NavIcons";
import { getPersonCount } from "./PersonFilterBar";

interface GlobalPersonFilterProps {
  people: readonly PersonDto[];
  onManage?: () => void;
  lockEpoch: number;
  ignoredPersonIds?: readonly number[];
  onChangeIgnoredPersonIds?: (ids: number[]) => void;
}

export function GlobalPersonFilter({
  people,
  onManage,
  lockEpoch,
  ignoredPersonIds = [],
  onChangeIgnoredPersonIds,
}: GlobalPersonFilterProps) {
  const { t, formatInt } = useI18n();
  const filter = useGlobalPersonFilter();
  const { openContextMenu } = useContextMenu();
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const popover = useRef<HTMLDivElement>(null);
  const listboxId = useId();
  const [openEpoch, setOpenEpoch] = useState<number | null>(null);
  const activePeople = people.filter((person) => !person.archived);
  const open = openEpoch === lockEpoch && activePeople.length > 0 && filter !== null;
  const selectedId = filter?.selectedPersonId ?? null;
  const selected = activePeople.find((person) => person.id === selectedId);
  const everyone = t("register-person-all");

  useEffect(() => {
    if (!open) return;
    const box = popover.current;
    box?.querySelector<HTMLElement>('[role="option"][aria-selected="true"]')?.focus();
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onOutside = (event: Event) => {
      if (event.target instanceof Element &&
          !root.current?.contains(event.target) &&
          !event.target.closest(".context-menu")) {
        setOpenEpoch(null);
      }
    };
    const onEscape = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented) {
        event.preventDefault();
        setOpenEpoch(null);
        trigger.current?.focus();
      }
    };
    document.addEventListener("pointerdown", onOutside);
    document.addEventListener("click", onOutside);
    document.addEventListener("keydown", onEscape);
    return () => {
      document.removeEventListener("pointerdown", onOutside);
      document.removeEventListener("click", onOutside);
      document.removeEventListener("keydown", onEscape);
    };
  }, [open]);

  if (!filter || activePeople.length === 0) return null;

  const ignored = new Set(ignoredPersonIds);
  const ignoredPeople = people.filter((person) => ignored.has(person.id));
  const closeAndFocus = () => {
    setOpenEpoch(null);
    trigger.current?.focus();
  };
  const choose = (id: number | null) => {
    filter.setSelectedPersonId(selectedId === id ? null : id);
    closeAndFocus();
  };
  const changeIgnored = (ids: number[]) => {
    onChangeIgnoredPersonIds?.(ids);
    closeAndFocus();
  };
  const stopIgnoring = (person: PersonDto) => changeIgnored([...ignored].filter((id) => id !== person.id));
  const onListKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
    const options = [...event.currentTarget.querySelectorAll<HTMLElement>('[role="option"]')];
    const index = options.indexOf(document.activeElement as HTMLElement);
    const next = event.key === "Home" ? 0
      : event.key === "End" ? options.length - 1
      : event.key === "ArrowDown" ? (index + 1) % options.length
      : index <= 0 ? options.length - 1 : index - 1;
    event.preventDefault();
    options[next]?.focus();
  };
  const openKeyboardMenu = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.key !== "ContextMenu" && !(event.shiftKey && event.key === "F10")) return;
    event.preventDefault();
    const { left, bottom } = event.currentTarget.getBoundingClientRect();
    event.currentTarget.dispatchEvent(new MouseEvent("contextmenu", {
      bubbles: true, cancelable: true, clientX: left, clientY: bottom,
    }));
  };

  const badge = (count: number | undefined, testId?: string) => count === undefined ? null : (
    <span className="person-chip-count mono-num" data-testid={testId} aria-hidden="true">
      {formatInt(count)}
    </span>
  );
  const option = (person?: PersonDto) => {
    const id = person?.id ?? null;
    const active = selectedId === id;
    const count = person ? getPersonCount(filter.screenCounts?.countsByPersonId, person.id)
      : filter.screenCounts?.totalCount;
    return (
      <button
        key={id ?? "all"}
        type="button"
        role="option"
        tabIndex={-1}
        aria-selected={active}
        className={[
          "global-person-option",
          active ? "global-person-option--active" : "",
          count === 0 && !active ? "person-chip--zero" : "",
        ].filter(Boolean).join(" ")}
        data-person-chip={person?.id}
        data-testid={`global-person-option-${id ?? "all"}`}
        onClick={() => choose(id)}
        onKeyDown={person && onChangeIgnoredPersonIds ? openKeyboardMenu : undefined}
        onContextMenu={person && onChangeIgnoredPersonIds ? (event) => openContextMenu(event, [{
          id: "ignore-person",
          label: t("contrib-ignore-person", { name: person.preferred_name }),
          onSelect: () => {
            if (active) filter.setSelectedPersonId(null);
            changeIgnored([...ignored, person.id]);
          },
        }]) : undefined}
      >
        {person && <span className="owner-dot person-chip-dot" style={{ background: person.color }} aria-hidden="true" />}
        <span className="global-person-name">{person?.preferred_name ?? everyone}</span>
        {badge(count, `person-chip-count-${id ?? "all"}`)}
        {active && <span aria-hidden="true">✓</span>}
      </button>
    );
  };

  return (
    <div className="global-person-filter" data-testid="global-person-filter" ref={root}
      onBlur={(event) => {
        if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget as Node) &&
          !(event.relatedTarget instanceof Element && event.relatedTarget.closest(".context-menu"))) {
          setOpenEpoch(null);
        }
      }}
    >
      <button
        type="button"
        className={selected ? "global-person-filter-trigger global-person-filter-trigger--active" : "global-person-filter-trigger"}
        data-testid="global-person-filter-trigger"
        ref={trigger}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listboxId : undefined}
        title={selected ? t("global-person-filter-active-tooltip", { name: selected.preferred_name }) : t("global-person-filter-aria")}
        onClick={() => setOpenEpoch(open ? null : lockEpoch)}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown" && !open) {
            event.preventDefault();
            setOpenEpoch(lockEpoch);
          }
        }}
      >
        {selected ? (
          <span className="owner-dot person-chip-dot" style={{ background: selected.color }} aria-hidden="true" />
        ) : (
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
            <circle cx="9" cy="7" r="3" />
            <path d="M3 20v-2a4 4 0 0 1 4-4h4a4 4 0 0 1 4 4v2m1-16a3 3 0 0 1 0 6m2 4a4 4 0 0 1 3 4v2" />
          </svg>
        )}
        <span className="global-person-name">{selected?.preferred_name ?? everyone}</span>
        {!selected && badge(filter.screenCounts?.totalCount)}
        <ChevronIcon direction={open ? "up" : "down"} size={11} />
      </button>
      {selected && (
        <button
          type="button"
          className="global-person-filter-clear"
          data-testid="global-person-filter-clear"
          aria-label={t("global-person-filter-clear")}
          title={t("global-person-filter-clear")}
          onClick={() => choose(null)}
        >
          ×
        </button>
      )}
      {open && (
        <div className="global-person-filter-popover" ref={popover}>
          <div
            data-testid="global-person-filter-popover"
            role="listbox"
            id={listboxId}
            aria-label={t("global-person-filter-aria")}
            onKeyDown={onListKeyDown}
          >
            {option()}
            {activePeople.filter((person) => !ignored.has(person.id)).map(option)}
          </div>
          {onManage && (
            <div className="global-person-popover-section">
              <button type="button" className="global-person-option" onClick={() => {
                setOpenEpoch(null);
                onManage();
              }}>
                {t("global-person-filter-manage")}
              </button>
            </div>
          )}
          {ignoredPeople.length > 0 && (
            <div className="global-person-popover-section" role="group" aria-label={t("global-person-filter-ignored")}>
              <div className="global-person-popover-label">{t("global-person-filter-ignored")}</div>
              {ignoredPeople.map((person) => (
                <button
                  key={person.id}
                  type="button"
                  className="global-person-option"
                  data-testid={`global-person-ignored-${person.id}`}
                  aria-label={t("contrib-unignore-person", { name: person.preferred_name })}
                  title={t("contrib-unignore-person", { name: person.preferred_name })}
                  onClick={() => stopIgnoring(person)}
                  onKeyDown={openKeyboardMenu}
                  onContextMenu={(event) => openContextMenu(event, [{
                    id: "unignore-person",
                    label: t("contrib-unignore-person", { name: person.preferred_name }),
                    onSelect: () => stopIgnoring(person),
                  }])}
                >
                  <span className="owner-dot person-chip-dot" style={{ background: person.color }} aria-hidden="true" />
                  <span className="global-person-name">{person.preferred_name}</span>
                </button>
              ))}
              <button type="button" className="global-person-option" onClick={() => changeIgnored([])}>
                {t("contrib-unignore-all")}
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
