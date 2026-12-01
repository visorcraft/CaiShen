// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import { useI18n } from "@/i18n/I18nProvider";
import type { CaiShenClient } from "@/ipc/client";
import type { AccountRowDto, PersonDetailDto, PersonDto, PersonKind } from "@/ipc/types";
import { AddPersonDialog, OWNER_COLOR_SWATCHES } from "./AddPersonDialog";
import { StatusBanner, type BannerMessage } from "./StatusBanner";
import { useToast } from "./ToastProvider";
import { useScreenActions } from "./useScreenActions";

export interface PersonUsageAccountInput {
  closed_on?: string | null;
  owner_ids?: readonly number[] | null;
  owner_person_id?: number | null;
  additional_owner_ids?: readonly number[] | null;
}

export interface PersonUsageSummary {
  openCount: number;
  totalCount: number;
  isOnlyActivePerson: boolean;
}

export function computePersonUsageCounts(
  people: readonly Pick<PersonDto, "id" | "archived">[],
  accounts: readonly PersonUsageAccountInput[],
): Record<number, PersonUsageSummary> {
  const activePeopleCount = people.reduce(
    (sum, person) => sum + (person.archived ? 0 : 1),
    0,
  );
  const summaries: Record<number, PersonUsageSummary> = {};
  for (const person of people) {
    summaries[person.id] = {
      openCount: 0,
      totalCount: 0,
      isOnlyActivePerson: !person.archived && activePeopleCount === 1,
    };
  }

  for (const account of accounts) {
    const uniqueOwners = new Set<number>();
    if (Array.isArray(account.owner_ids)) {
      for (const ownerId of account.owner_ids) {
        if (typeof ownerId === "number") {
          uniqueOwners.add(ownerId);
        }
      }
    }
    if (typeof account.owner_person_id === "number") {
      uniqueOwners.add(account.owner_person_id);
    }
    if (Array.isArray(account.additional_owner_ids)) {
      for (const ownerId of account.additional_owner_ids) {
        if (typeof ownerId === "number") {
          uniqueOwners.add(ownerId);
        }
      }
    }

    const isOpen = !(
      typeof account.closed_on === "string" && account.closed_on.trim().length > 0
    );

    for (const ownerId of uniqueOwners) {
      const entry = summaries[ownerId];
      if (!entry) continue;
      entry.totalCount += 1;
      if (isOpen) {
        entry.openCount += 1;
      }
    }
  }

  return summaries;
}

export interface SettingsPeopleBladeProps {
  client: CaiShenClient;
  people?: PersonDto[];
  accounts?: AccountRowDto[];
  isReadOnlyMismatch?: boolean;
  lockEpoch?: number;
  onPeopleUpdated?: () => Promise<void> | void;
  onLockedError?: () => void;
}

function noopLockedError() {}

function personDisplayName(person: PersonDto): string {
  return person.preferred_name?.trim() || person.legal_name;
}

function mergePersonDetail(current: PersonDto, updated: PersonDetailDto): PersonDto {
  const nextKind: PersonKind =
    updated.kind === "adult" || updated.kind === "minor" || updated.kind === "entity"
      ? updated.kind
      : current.kind;
  return {
    ...current,
    legal_name: updated.legal_name,
    preferred_name: updated.preferred_name,
    kind: nextKind,
    color: updated.color || current.color,
    relationship: updated.relationship ?? null,
    archived: updated.archived,
  };
}

function personKindLabelKey(kind: PersonDto["kind"]) {
  if (kind === "minor") return "person-kind-minor" as const;
  if (kind === "entity") return "person-kind-entity" as const;
  return "person-kind-adult" as const;
}

export const SettingsPeopleBlade = memo(function SettingsPeopleBlade({
  client,
  people: peopleProp,
  accounts: accountsProp,
  isReadOnlyMismatch = false,
  lockEpoch = 0,
  onPeopleUpdated,
  onLockedError,
}: SettingsPeopleBladeProps) {
  const { t } = useI18n();
  const { pushToast } = useToast();
  const [peopleList, setPeopleList] = useState<PersonDto[]>(() => peopleProp ?? []);
  const [accountsList, setAccountsList] = useState<AccountRowDto[]>(() => accountsProp ?? []);
  const [loading, setLoading] = useState<boolean>(
    peopleProp === undefined || accountsProp === undefined,
  );
  const [editingColorPersonId, setEditingColorPersonId] = useState<number | null>(null);
  const [busyPersonId, setBusyPersonId] = useState<number | null>(null);
  const [banner, setBanner] = useState<BannerMessage | null>(null);
  const [savingOrder, setSavingOrder] = useState(false);
  const orderInFlight = useRef(false);
  const draggedPersonId = useRef<number | null>(null);
  const [personDialogMode, setPersonDialogMode] = useState<"create" | "edit" | null>(null);
  const [personDialogTarget, setPersonDialogTarget] = useState<PersonDto | null>(null);

  const mountedRef = useRef(true);
  const lockEpochRef = useRef(lockEpoch);
  lockEpochRef.current = lockEpoch;
  const openedAtEpochRef = useRef(lockEpoch);
  const busyPersonRef = useRef<number | null>(null);
  const swatchContainersRef = useRef<Map<number, HTMLDivElement>>(new Map());

  const { handleError } = useScreenActions({
    client,
    onLockedError: onLockedError ?? (() => {}),
    onBanner: setBanner,
  });

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    busyPersonRef.current = null;
    setEditingColorPersonId(null);
    setBusyPersonId(null);
    setBanner(null);
  }, [lockEpoch]);

  useEffect(() => {
    setPersonDialogMode(null);
    setPersonDialogTarget(null);
  }, [lockEpoch, isReadOnlyMismatch]);

  useEffect(() => {
    if (peopleProp !== undefined) {
      setPeopleList(peopleProp);
    }
  }, [peopleProp]);

  useEffect(() => {
    if (accountsProp !== undefined) {
      setAccountsList(accountsProp);
    }
  }, [accountsProp]);

  useEffect(() => {
    const needPeople = peopleProp === undefined;
    const needAccounts = accountsProp === undefined;
    if (!needPeople && !needAccounts) {
      setLoading(false);
      return;
    }

    const epochAtStart = lockEpochRef.current;
    let cancelled = false;
    setLoading(true);

    void Promise.all([
      needPeople ? client.listPeople() : Promise.resolve(null),
      needAccounts
        ? client.listAccounts({ include_closed: true }).then((view) => view.rows)
        : Promise.resolve(null),
    ])
      .then(([loadedPeople, loadedAccounts]) => {
        if (cancelled || !mountedRef.current || lockEpochRef.current !== epochAtStart) {
          return;
        }
        if (loadedPeople !== null) {
          setPeopleList(loadedPeople);
        }
        if (loadedAccounts !== null) {
          setAccountsList(loadedAccounts);
        }
      })
      .catch((err) => {
        if (cancelled || !mountedRef.current || lockEpochRef.current !== epochAtStart) {
          return;
        }
        handleError(err);
      })
      .finally(() => {
        if (!cancelled && mountedRef.current && lockEpochRef.current === epochAtStart) {
          setLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [client, peopleProp, accountsProp, lockEpoch, handleError]);

  const usageByPersonId = useMemo(
    () => computePersonUsageCounts(peopleList, accountsList),
    [peopleList, accountsList],
  );

  const activePeople = useMemo(
    () => peopleList.filter((person) => !person.archived),
    [peopleList],
  );

  const archivedPeople = useMemo(
    () => peopleList.filter((person) => person.archived),
    [peopleList],
  );

  const handleSelectColor = useCallback(
    async (person: PersonDto, nextColor: string) => {
      if (isReadOnlyMismatch || busyPersonRef.current !== null || busyPersonId !== null) return;
      if (person.color === nextColor) return;

      const epochAtStart = lockEpochRef.current;
      const previousColor = person.color;
      busyPersonRef.current = person.id;
      setBusyPersonId(person.id);
      setBanner(null);
      setPeopleList((prev) =>
        prev.map((item) => (item.id === person.id ? { ...item, color: nextColor } : item)),
      );

      try {
        const updated = await client.updatePerson(person.id, { color: nextColor });
        if (!mountedRef.current || lockEpochRef.current !== epochAtStart) {
          return;
        }
        setPeopleList((prev) =>
          prev.map((item) =>
            item.id === person.id
              ? { ...item, color: updated.color ?? nextColor }
              : item,
          ),
        );
        pushToast({
          kind: "success",
          text: t("settings-people-color-updated-toast", {
            name: personDisplayName(person),
          }),
        });
        await onPeopleUpdated?.();
      } catch (err) {
        if (!mountedRef.current || lockEpochRef.current !== epochAtStart) {
          return;
        }
        setPeopleList((prev) =>
          prev.map((item) =>
            item.id === person.id ? { ...item, color: previousColor } : item,
          ),
        );
        handleError(err);
      } finally {
        if (mountedRef.current && lockEpochRef.current === epochAtStart) {
          busyPersonRef.current = null;
          setBusyPersonId(null);
        }
      }
    },
    [busyPersonId, client, handleError, isReadOnlyMismatch, onPeopleUpdated, pushToast, t],
  );

  const handleSwatchKeyDown = useCallback(
    (person: PersonDto, index: number, e: KeyboardEvent<HTMLButtonElement>) => {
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
        void handleSelectColor(person, nextColor);
      }
      const container = swatchContainersRef.current.get(person.id);
      const buttons = container?.querySelectorAll<HTMLButtonElement>(".owner-color-swatch");
      buttons?.[nextIndex]?.focus();
    },
    [handleSelectColor],
  );

  const handleClosePersonDialog = useCallback(() => {
    setPersonDialogMode(null);
    setPersonDialogTarget(null);
  }, []);

  const handleOpenCreatePerson = useCallback(() => {
    if (isReadOnlyMismatch) return;
    openedAtEpochRef.current = lockEpochRef.current;
    setPersonDialogTarget(null);
    setPersonDialogMode("create");
  }, [isReadOnlyMismatch]);

  const handleOpenEditPerson = useCallback(
    (person: PersonDto) => {
      if (isReadOnlyMismatch) return;
      openedAtEpochRef.current = lockEpochRef.current;
      setPersonDialogTarget(person);
      setPersonDialogMode("edit");
    },
    [isReadOnlyMismatch],
  );

  const handlePersonCreated = useCallback(
    async (created: PersonDto) => {
      if (!mountedRef.current || lockEpochRef.current !== openedAtEpochRef.current) {
        return;
      }
      setPeopleList((prev) =>
        prev.some((item) => item.id === created.id) ? prev : [...prev, created],
      );
      try {
        await onPeopleUpdated?.();
      } catch {
        // Parent refresh failures must not undo the person just added locally.
      }
    },
    [onPeopleUpdated],
  );

  const handlePersonUpdated = useCallback(
    async (updated: PersonDetailDto) => {
      if (!mountedRef.current || lockEpochRef.current !== openedAtEpochRef.current) {
        return;
      }
      setPeopleList((prev) =>
        prev.map((item) => (item.id === updated.id ? mergePersonDetail(item, updated) : item)),
      );
      try {
        await onPeopleUpdated?.();
      } catch {
        // Parent refresh failures must not undo the edit just applied locally.
      }
    },
    [onPeopleUpdated],
  );

  const handleArchiveToggle = useCallback(
    async (person: PersonDto, nextArchived: boolean) => {
      if (isReadOnlyMismatch || busyPersonRef.current !== null || busyPersonId !== null) return;
      const usage = usageByPersonId[person.id];
      if (nextArchived && usage?.isOnlyActivePerson) return;

      const epochAtStart = lockEpochRef.current;
      busyPersonRef.current = person.id;
      setBusyPersonId(person.id);
      setBanner(null);

      try {
        const updated = nextArchived
          ? await client.archivePerson(person.id)
          : await client.unarchivePerson(person.id);
        if (!mountedRef.current || lockEpochRef.current !== epochAtStart) {
          return;
        }
        setPeopleList((prev) =>
          prev.map((item) =>
            item.id === person.id ? { ...item, archived: updated.archived } : item,
          ),
        );
        if (nextArchived && editingColorPersonId === person.id) {
          setEditingColorPersonId(null);
        }
        pushToast({
          kind: "success",
          text: t(
            nextArchived
              ? "settings-people-archived-toast"
              : "settings-people-restored-toast",
            { name: personDisplayName(person) },
          ),
        });
        await onPeopleUpdated?.();
      } catch (err) {
        if (!mountedRef.current || lockEpochRef.current !== epochAtStart) {
          return;
        }
        handleError(err);
      } finally {
        if (mountedRef.current && lockEpochRef.current === epochAtStart) {
          busyPersonRef.current = null;
          setBusyPersonId(null);
        }
      }
    },
    [
      busyPersonId,
      client,
      editingColorPersonId,
      handleError,
      isReadOnlyMismatch,
      onPeopleUpdated,
      pushToast,
      t,
      usageByPersonId,
    ],
  );

  async function movePerson(sourceId: number, targetIndex: number) {
    const sourceIndex = activePeople.findIndex((person) => person.id === sourceId);
    if (isReadOnlyMismatch || orderInFlight.current || sourceIndex < 0 ||
        sourceIndex === targetIndex || targetIndex < 0 || targetIndex >= activePeople.length) {
      return;
    }
    const next = [...activePeople];
    const [person] = next.splice(sourceIndex, 1);
    if (!person) return;
    next.splice(targetIndex, 0, person);

    const epoch = lockEpochRef.current;
    const isCurrent = () => mountedRef.current && lockEpochRef.current === epoch;
    orderInFlight.current = true;
    setSavingOrder(true);
    setBanner(null);
    try {
      await client.updateBookSettings({ person_order: next.map((entry) => entry.id) });
      if (isCurrent()) {
        const ranks = new Map(next.map((entry, rank) => [entry.id, rank]));
        setPeopleList((current) => [...current].sort((a, b) =>
          (ranks.get(a.id) ?? ranks.size) - (ranks.get(b.id) ?? ranks.size),
        ));
        await onPeopleUpdated?.();
      }
    } catch (err) {
      if (isCurrent()) handleError(err);
    } finally {
      orderInFlight.current = false;
      if (isCurrent()) setSavingOrder(false);
    }
  }

  const renderPersonCard = (person: PersonDto, index: number) => {
    const usage = usageByPersonId[person.id] ?? {
      openCount: 0,
      totalCount: 0,
      isOnlyActivePerson: false,
    };
    const displayName = personDisplayName(person);
    const isEditingColor = editingColorPersonId === person.id;
    const isBusy = busyPersonId === person.id;
    const currentColor = person.color || OWNER_COLOR_SWATCHES[0] || "#2D7FF9";
    const selectedSwatchIndex = OWNER_COLOR_SWATCHES.indexOf(currentColor);
    const guardId = `settings-person-archive-guard-${person.id}`;
    const showSoleActiveGuard = !person.archived && usage.isOnlyActivePerson;
    const showOpenAccountsGuard =
      !person.archived && !usage.isOnlyActivePerson && usage.openCount > 0;

    let usageLabel: string;
    let usageModifier: string;
    if (usage.openCount > 0) {
      usageLabel = t("settings-people-usage-open", { count: usage.openCount });
      usageModifier = "settings-person-usage-badge--linked";
    } else if (usage.totalCount > 0) {
      usageLabel = t("settings-people-usage-closed-only", { count: usage.totalCount });
      usageModifier = "settings-person-usage-badge--closed";
    } else {
      usageLabel = t("settings-people-usage-none");
      usageModifier = "settings-person-usage-badge--empty";
    }

    return (
      <article
        key={person.id}
        className={
          person.archived
            ? "settings-person-card settings-person-card--archived"
            : "settings-person-card"
        }
        data-testid={`settings-person-card-${person.id}`}
        onDragOver={(event) => {
          if (!person.archived && draggedPersonId.current !== null) {
            event.preventDefault();
            event.dataTransfer.dropEffect = "move";
          }
        }}
        onDrop={(event) => {
          const source = draggedPersonId.current;
          if (source === null || person.archived || source === person.id) return;
          event.preventDefault();
          draggedPersonId.current = null;
          const sourceIndex = activePeople.findIndex((entry) => entry.id === source);
          const bounds = event.currentTarget.getBoundingClientRect();
          const after = event.clientY >= bounds.top + bounds.height / 2;
          const targetIndex = index + Number(after) - Number(sourceIndex < index);
          void movePerson(source, targetIndex);
        }}
      >
        <div className="settings-person-card-header">
          <div className="settings-person-identity">
            <span className="chip person-chip">
              <span
                className="owner-dot person-chip-dot"
                style={{ background: currentColor }}
                aria-hidden="true"
              />
              <span>{displayName}</span>
            </span>
            {person.legal_name && person.legal_name !== displayName && (
              <span className="settings-person-legal-name">{person.legal_name}</span>
            )}
            <span className="badge">{t(personKindLabelKey(person.kind))}</span>
            {person.relationship && (
              <span className="settings-person-relationship">{person.relationship}</span>
            )}
            {person.archived && (
              <span className="badge badge--aging">{t("settings-people-archived-badge")}</span>
            )}
          </div>

          <div className="settings-person-card-meta">
            <span
              className={`settings-person-usage-badge mono-num ${usageModifier}`}
              data-testid={`settings-person-usage-${person.id}`}
            >
              {usageLabel}
            </span>
            <div className="settings-person-actions">
              {!person.archived && !isReadOnlyMismatch && activePeople.length > 1 && (
                <>
                  <span
                    aria-hidden="true"
                    className="sidebar-layout-grip"
                    draggable={!savingOrder}
                    onDragStart={(event) => {
                      draggedPersonId.current = person.id;
                      event.dataTransfer.setData("text/plain", String(person.id));
                      event.dataTransfer.effectAllowed = "move";
                    }}
                    onDragEnd={() => { draggedPersonId.current = null; }}
                  >⠿</span>
                  <button type="button" className="btn-sm"
                    aria-label={t("nav-customize-up", { item: displayName })}
                    disabled={savingOrder || index === 0}
                    onClick={() => void movePerson(person.id, index - 1)}
                  >↑</button>
                  <button type="button" className="btn-sm"
                    aria-label={t("nav-customize-down", { item: displayName })}
                    disabled={savingOrder || index === activePeople.length - 1}
                    onClick={() => void movePerson(person.id, index + 1)}
                  >↓</button>
                </>
              )}
              <button
                type="button"
                className="btn-sm"
                disabled={isReadOnlyMismatch || isBusy}
                data-testid={`settings-person-edit-details-btn-${person.id}`}
                onClick={() => {
                  if (isReadOnlyMismatch || isBusy) return;
                  handleOpenEditPerson(person);
                }}
              >
                {t("settings-people-edit-details")}
              </button>
              <button
                type="button"
                className="btn-sm"
                aria-expanded={isEditingColor}
                disabled={isReadOnlyMismatch || isBusy}
                data-testid={`settings-person-edit-color-btn-${person.id}`}
                onClick={() =>
                  setEditingColorPersonId((prev) => (prev === person.id ? null : person.id))
                }
              >
                {t(isEditingColor ? "settings-people-close-color" : "settings-people-edit-color")}
              </button>
              {person.archived ? (
                <button
                  type="button"
                  className="btn-sm"
                  disabled={isReadOnlyMismatch || isBusy}
                  data-testid={`settings-person-unarchive-btn-${person.id}`}
                  onClick={() => void handleArchiveToggle(person, false)}
                >
                  {t("settings-people-unarchive-btn")}
                </button>
              ) : (
                <button
                  type="button"
                  className="btn-sm"
                  disabled={isReadOnlyMismatch || isBusy || usage.isOnlyActivePerson}
                  aria-describedby={
                    showSoleActiveGuard || showOpenAccountsGuard ? guardId : undefined
                  }
                  data-testid={`settings-person-archive-btn-${person.id}`}
                  onClick={() => void handleArchiveToggle(person, true)}
                >
                  {t("settings-people-archive-btn")}
                </button>
              )}
            </div>
          </div>
        </div>

        {(showSoleActiveGuard || showOpenAccountsGuard) && (
          <div
            id={guardId}
            role="note"
            className={
              showSoleActiveGuard
                ? "settings-person-archive-guard settings-person-archive-guard--blocked"
                : "settings-person-archive-guard settings-person-archive-guard--warn"
            }
            data-testid={`settings-person-archive-guard-${person.id}`}
          >
            {showSoleActiveGuard
              ? t("settings-people-guard-sole-active")
              : t("settings-people-guard-open-accounts", { count: usage.openCount })}
          </div>
        )}

        {isEditingColor && (
          <div
            className="settings-person-color-editor"
            data-testid={`settings-person-color-editor-${person.id}`}
          >
            <div
              ref={(el) => {
                if (el) {
                  swatchContainersRef.current.set(person.id, el);
                } else {
                  swatchContainersRef.current.delete(person.id);
                }
              }}
              className="owner-color-swatches"
              role="radiogroup"
              aria-label={t("person-color-presets-aria")}
              data-testid={`settings-person-color-swatches-${person.id}`}
            >
              {OWNER_COLOR_SWATCHES.map((swatch, index) => {
                const isSelected = currentColor === swatch;
                const isTabStop =
                  isSelected || (selectedSwatchIndex === -1 && index === 0);
                return (
                  <button
                    key={swatch}
                    type="button"
                    role="radio"
                    aria-checked={isSelected}
                    aria-label={swatch}
                    title={swatch}
                    data-swatch={swatch}
                    tabIndex={isTabStop ? 0 : -1}
                    disabled={isReadOnlyMismatch || isBusy}
                    className={
                      isSelected
                        ? "owner-color-swatch owner-color-swatch--selected"
                        : "owner-color-swatch"
                    }
                    style={{ background: swatch }}
                    onClick={() => void handleSelectColor(person, swatch)}
                    onKeyDown={(e) => handleSwatchKeyDown(person, index, e)}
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
            <div className="person-chip-preview-row">
              <span className="person-chip-preview-label">
                {t("person-chip-preview-label")}
              </span>
              <span
                className="chip person-chip person-chip-preview"
                data-testid={`settings-person-chip-preview-${person.id}`}
              >
                <span
                  className="owner-dot person-chip-dot"
                  style={{ background: currentColor }}
                  aria-hidden="true"
                />
                <span>{displayName}</span>
              </span>
            </div>
          </div>
        )}
      </article>
    );
  };

  return (
    <div className="settings-subpage" data-testid="settings-panel-people">
      <header className="settings-pane-header">
        <div className="settings-pane-header-left">
          <h2 className="settings-pane-title">{t("settings-blade-people")}</h2>
          <p className="settings-pane-subtitle">{t("settings-people-subtitle")}</p>
        </div>
        <button
          type="button"
          className="btn-primary btn-sm"
          data-testid="settings-people-add-btn"
          disabled={isReadOnlyMismatch}
          onClick={handleOpenCreatePerson}
        >
          {t("dialog-person-title")}
        </button>
      </header>

      <div className="settings-pane-scroll">
        <StatusBanner banner={banner} />

        {loading && peopleList.length === 0 ? (
          <section className="settings-section">
            <p className="field-hint">{t("loading-screen")}</p>
          </section>
        ) : peopleList.length === 0 ? (
          <section className="settings-section" data-testid="settings-people-empty">
            <p className="field-hint">{t("settings-people-empty")}</p>
          </section>
        ) : (
          <>
            <section className="settings-section" data-testid="settings-people-active-section">
              <h3 className="settings-section-title mono-num">
                {t("settings-people-active-heading", { count: activePeople.length })}
              </h3>
              {!isReadOnlyMismatch && activePeople.length > 1 && (
                <p className="field-hint">{t("settings-people-reorder-hint")}</p>
              )}
              <div className="settings-people-list">
                {activePeople.map(renderPersonCard)}
              </div>
            </section>

            {archivedPeople.length > 0 && (
              <section
                className="settings-section"
                data-testid="settings-people-archived-section"
              >
                <h3 className="settings-section-title mono-num">
                  {t("settings-people-archived-heading", { count: archivedPeople.length })}
                </h3>
                <div className="settings-people-list">
                  {archivedPeople.map(renderPersonCard)}
                </div>
              </section>
            )}
          </>
        )}
      </div>

      <AddPersonDialog
        open={personDialogMode !== null}
        client={client}
        lockEpoch={lockEpoch}
        readOnly={isReadOnlyMismatch}
        personToEdit={personDialogTarget}
        onClose={handleClosePersonDialog}
        onCreated={handlePersonCreated}
        onUpdated={handlePersonUpdated}
        onLockedError={onLockedError ?? noopLockedError}
      />
    </div>
  );
});
