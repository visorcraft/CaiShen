// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { LedgerWriteButton, LedgerWriteForm } from "./LedgerWriteControls";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
} from "react";
import { useI18n } from "@/i18n/I18nProvider";
import { getCachedCollator } from "@/i18n/format";
import type { CaiShenClient } from "@/ipc/client";
import type { BenefitsRecordDto, PersonDto, ViewMode } from "@/ipc/types";
import { CollapsibleFormCard } from "./CollapsibleFormCard";
import { copyPlainText, useContextMenu, type ContextMenuEntry } from "./ContextMenu";
import { EmptyState } from "./EmptyState";
import { useGlobalPersonFilter, useReportGlobalPersonCounts } from "@/hooks/useGlobalPersonFilter";
import { PersonFilterBar } from "./PersonFilterBar";
import { CollapsibleHeaderSection, ScreenHeader, useScreenChrome, withScreenChrome } from "./ScreenHeader";
import { StatusBanner, type BannerMessage } from "./StatusBanner";
import { useToast } from "./ToastProvider";
import { useConfirmDialog } from "./ConfirmDialog";
import {
  SortableHeader,
  SpreadsheetScrollFrame,
  SpreadsheetToolbar,
  ViewModeToggle,
  compareStrings,
  useSheetSort,
} from "./spreadsheet";
import { useTableColumns, type TableColumnDef } from "./TableColumns";
import { useScreenActions } from "./useScreenActions";

type BenefitSortCol = "program" | "person" | "username" | "notes";

/** Exportable columns in `buildBenefitsTsv` order. */
const BENEFITS_TSV_COLUMN_IDS = [
  "program",
  "person",
  "username",
  "notes",
] as const satisfies readonly BenefitSortCol[];

export interface BenefitsKpiMetrics {
  totalBenefits: number;
  coveredPeopleCount: number;
  withPortalUrlCount: number;
  missingPortalUrlCount: number;
  withUsernameCount: number;
  loginReadyCount: number;
}

/**
 * Computes live summary KPI metrics over the given benefits records.
 * Benefits records carry no monetary balance and never enter net worth.
 */
export function computeBenefitsKpiMetrics(
  records: readonly BenefitsRecordDto[],
): BenefitsKpiMetrics {
  const peopleSet = new Set<number>();
  let withPortalUrlCount = 0;
  let withUsernameCount = 0;
  let loginReadyCount = 0;

  for (const record of records) {
    peopleSet.add(record.person_id);
    const hasUrl = Boolean(record.login_url && record.login_url.trim().length > 0);
    const hasUsername = Boolean(record.login_username && record.login_username.trim().length > 0);
    if (hasUrl) {
      withPortalUrlCount += 1;
    }
    if (hasUsername) {
      withUsernameCount += 1;
    }
    if (hasUrl && hasUsername) {
      loginReadyCount += 1;
    }
  }

  return {
    totalBenefits: records.length,
    coveredPeopleCount: peopleSet.size,
    withPortalUrlCount,
    missingPortalUrlCount: records.length - withPortalUrlCount,
    withUsernameCount,
    loginReadyCount,
  };
}

/**
 * Computes zero-IPC per-person benefit counts across the full benefits list.
 */
export function computeBenefitsCountsByPerson(
  records: readonly BenefitsRecordDto[],
): Map<number, number> {
  const counts = new Map<number, number>();
  for (const record of records) {
    counts.set(record.person_id, (counts.get(record.person_id) ?? 0) + 1);
  }
  return counts;
}

/**
 * Filters benefits records by optional person ID and case-insensitive search query
 * across program name, person name, portal username, portal URL, and notes.
 */
export function filterBenefitsRecords(
  records: readonly BenefitsRecordDto[],
  personId: number | null,
  query: string,
): BenefitsRecordDto[] {
  const q = query.trim().toLowerCase();
  return records.filter((record) => {
    if (personId !== null && record.person_id !== personId) {
      return false;
    }
    if (!q) {
      return true;
    }
    const haystack = [
      record.program_name,
      record.person_name,
      record.login_username ?? "",
      record.login_url ?? "",
      record.notes ?? "",
    ]
      .join(" ")
      .toLowerCase();
    return haystack.includes(q);
  });
}

export interface BenefitsScreenProps {
  client: CaiShenClient;
  benefits: BenefitsRecordDto[];
  people: PersonDto[];
  viewMode?: ViewMode;
  onChangeViewMode?: (next: ViewMode) => void;
  confirmBeforeDelete?: boolean;
  lockEpoch?: number;
  onDataUpdated: () => Promise<void>;
  onLockedError: () => void;
}

const COPIED_PILL_RESET_MS = 1800;

export const BenefitsScreen = withScreenChrome(function BenefitsScreen({
  client,
  benefits,
  people,
  viewMode = "boxes",
  onChangeViewMode,
  confirmBeforeDelete = true,
  lockEpoch = 0,
  onDataUpdated,
  onLockedError,
}: BenefitsScreenProps) {
  const { headerCollapsed } = useScreenChrome();
  const { locale, t } = useI18n();
  const { confirm } = useConfirmDialog();
  const { openContextMenu, openMenuAtElement } = useContextMenu();
  const { pushToast } = useToast();
  const activePeople = useMemo(() => people.filter((p) => !p.archived), [people]);
  const globalPersonFilter = useGlobalPersonFilter();
  const [localPersonId, setLocalPersonId] = useState<number | null>(null);
  const filterPersonId = globalPersonFilter ? globalPersonFilter.selectedPersonId : localPersonId;
  const setFilterPersonId = globalPersonFilter?.setSelectedPersonId ?? setLocalPersonId;
  const [searchQuery, setSearchQuery] = useState("");
  const { sortCol, sortDir, toggleSort } = useSheetSort<BenefitSortCol>("program");
  const collator = useMemo(() => getCachedCollator(locale), [locale]);
  const dash = t("balance-unknown-dash");
  const columns = useMemo<readonly TableColumnDef[]>(
    () => [
      { id: "program", label: t("sheet-col-program"), locked: true },
      { id: "person", label: t("sheet-col-person") },
      { id: "username", label: t("ret-benefits-login-user") },
      { id: "notes", label: t("sheet-col-notes") },
      { id: "actions", label: t("sheet-col-actions"), locked: true },
    ],
    [t],
  );
  const cols = useTableColumns("benefits", columns, lockEpoch);
  const [banner, setBanner] = useState<BannerMessage | null>(null);
  const { handleError, openExternalUrl: handleOpenLogin } = useScreenActions({
    client,
    onLockedError,
    onBanner: setBanner,
    onConflict: onDataUpdated,
  });

  const [editingBenefitId, setEditingBenefitId] = useState<number | null>(null);
  const [editingBenefitVersion, setEditingBenefitVersion] = useState<number>(1);
  const [benefitPersonId, setBenefitPersonId] = useState<number>(activePeople[0]?.id ?? 0);
  const [benefitProgram, setBenefitProgram] = useState("");
  const [benefitLoginUrl, setBenefitLoginUrl] = useState("");
  const [benefitLoginUser, setBenefitLoginUser] = useState("");
  const [benefitNotes, setBenefitNotes] = useState("");
  const formRef = useRef<HTMLFormElement | null>(null);
  const programInputRef = useRef<HTMLInputElement | null>(null);
  const [editFocusRequest, setEditFocusRequest] = useState(0);
  const benefitBusyRef = useRef(false);
  const [benefitBusy, setBenefitBusy] = useState(false);
  const [userFormExpanded, setUserFormExpanded] = useState<boolean | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const copiedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mountedRef = useRef(true);
  const lockEpochRef = useRef(lockEpoch);
  lockEpochRef.current = lockEpoch;
  const deletingBenefitIdsRef = useRef<Set<number>>(new Set());

  // Synchronously reset transient UI/filter/form state when lockEpoch changes
  // so no search text, filter selection, or partial input lingers across locks.
  const [seenLockEpoch, setSeenLockEpoch] = useState(lockEpoch);
  if (lockEpoch !== seenLockEpoch) {
    setSeenLockEpoch(lockEpoch);
    setEditFocusRequest(0);
    benefitBusyRef.current = false;
    setBenefitBusy(false);
    setLocalPersonId(null);
    setSearchQuery("");
    setBanner(null);
    setEditingBenefitId(null);
    setEditingBenefitVersion(1);
    setBenefitProgram("");
    setBenefitLoginUrl("");
    setBenefitLoginUser("");
    setBenefitNotes("");
    setUserFormExpanded(null);
    setCopiedKey(null);
  }

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (copiedTimerRef.current !== null) {
        clearTimeout(copiedTimerRef.current);
        copiedTimerRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (copiedTimerRef.current !== null) {
      clearTimeout(copiedTimerRef.current);
      copiedTimerRef.current = null;
    }
  }, [lockEpoch]);

  useEffect(() => {
    if (activePeople.length > 0 && !activePeople.some((p) => p.id === benefitPersonId)) {
      setBenefitPersonId(activePeople[0]!.id);
    }
  }, [activePeople, benefitPersonId]);

  const personCounts = useMemo(() => computeBenefitsCountsByPerson(benefits), [benefits]);

  const filteredBenefits = useMemo(
    () => filterBenefitsRecords(benefits, filterPersonId, searchQuery),
    [benefits, filterPersonId, searchQuery],
  );

  const kpiMetrics = useMemo(
    () => computeBenefitsKpiMetrics(filteredBenefits),
    [filteredBenefits],
  );

  const hasActiveFilters = filterPersonId !== null || searchQuery.trim().length > 0;

  const clearAllFilters = useCallback(() => {
    setFilterPersonId(null);
    setSearchQuery("");
  }, [setFilterPersonId]);

  const isFormExpanded =
    editingBenefitId !== null
      ? true
      : userFormExpanded !== null
        ? userFormExpanded
        : benefits.length === 0;

  useEffect(() => {
    if (editFocusRequest > 0 && isFormExpanded && editingBenefitId !== null) {
      const reducedMotion = document.documentElement.dataset.motion === "reduced"
        || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
      formRef.current?.scrollIntoView?.({ behavior: reducedMotion ? "auto" : "smooth", block: "nearest" });
      programInputRef.current?.focus({ preventScroll: true });
    }
  }, [editFocusRequest, isFormExpanded, editingBenefitId]);

  const resetBenefitForm = useCallback(() => {
    setEditingBenefitId(null);
    setEditingBenefitVersion(1);
    setBenefitProgram("");
    setBenefitLoginUrl("");
    setBenefitLoginUser("");
    setBenefitNotes("");
  }, []);

  const handleFormExpandedChange = useCallback(
    (next: boolean) => {
      if (!next && editingBenefitId !== null) {
        resetBenefitForm();
      }
      setUserFormExpanded(next);
    },
    [editingBenefitId, resetBenefitForm],
  );

  const handleCopyNonSecret = useCallback(
    async (key: string, value: string, toastText: string) => {
      const trimmed = value.trim();
      if (!trimmed) {
        return;
      }
      const epochAtStart = lockEpochRef.current;
      const ok = await copyPlainText(trimmed);
      if (!ok || !mountedRef.current || lockEpochRef.current !== epochAtStart) {
        return;
      }
      setCopiedKey(key);
      if (copiedTimerRef.current !== null) {
        clearTimeout(copiedTimerRef.current);
      }
      copiedTimerRef.current = setTimeout(() => {
        copiedTimerRef.current = null;
        if (mountedRef.current && lockEpochRef.current === epochAtStart) {
          setCopiedKey((curr) => (curr === key ? null : curr));
        }
      }, COPIED_PILL_RESET_MS);
      pushToast({ kind: "info", text: toastText });
    },
    [pushToast],
  );

  const submitBenefit = async () => {
    if (benefitBusyRef.current || !benefitPersonId || !benefitProgram.trim() || !formRef.current?.reportValidity()) {
      return;
    }
    const epoch = lockEpochRef.current;
    benefitBusyRef.current = true;
    setBenefitBusy(true);
    setBanner(null);
    try {
      const saved =
        editingBenefitId !== null
          ? await client.updateBenefitsRecord({
              id: editingBenefitId,
              expected_version: editingBenefitVersion,
              person_id: benefitPersonId,
              program_name: benefitProgram.trim(),
              login_url: benefitLoginUrl.trim() || null,
              login_username: benefitLoginUser.trim() || null,
              notes: benefitNotes.trim() || null,
            })
          : await client.createBenefitsRecord({
              person_id: benefitPersonId,
              program_name: benefitProgram.trim(),
              login_url: benefitLoginUrl.trim() || null,
              login_username: benefitLoginUser.trim() || null,
              notes: benefitNotes.trim() || null,
            });
      if (!mountedRef.current || epoch !== lockEpochRef.current) return;
      resetBenefitForm();
      setUserFormExpanded(false);
      pushToast({ kind: "success", text: t("ret-benefits-saved", { name: saved.program_name }) });
      await onDataUpdated();
    } catch (err) {
      if (mountedRef.current && epoch === lockEpochRef.current) handleError(err);
    } finally {
      if (mountedRef.current && epoch === lockEpochRef.current) {
        benefitBusyRef.current = false;
        setBenefitBusy(false);
      }
    }
  };

  const startEditBenefit = useCallback((b: BenefitsRecordDto) => {
    setEditingBenefitId(b.id);
    setEditingBenefitVersion(b.version);
    setBenefitPersonId(b.person_id);
    setBenefitProgram(b.program_name);
    setBenefitLoginUrl(b.login_url ?? "");
    setBenefitLoginUser(b.login_username ?? "");
    setBenefitNotes(b.notes ?? "");
    setUserFormExpanded(true);
    setEditFocusRequest((n) => n + 1);
  }, []);

  const handleDeleteBenefit = useCallback(
    async (id: number) => {
      if (deletingBenefitIdsRef.current.has(id)) {
        return;
      }
      const startEpoch = lockEpochRef.current;
      const target = benefits.find((r) => r.id === id);
      deletingBenefitIdsRef.current.add(id);
      try {
        const ok = await confirm({
          message: target
            ? t("confirm-delete-named-prompt", { name: target.program_name })
            : t("confirm-delete-prompt"),
          confirmBeforeDelete,
        });
        if (!ok || !mountedRef.current || lockEpochRef.current !== startEpoch) {
          return;
        }
        setBanner(null);
        try {
          await client.deleteBenefitsRecord(id);
          if (!mountedRef.current || lockEpochRef.current !== startEpoch) return;
          if (editingBenefitId === id) {
            resetBenefitForm();
          }
          pushToast({ kind: "success", text: t("ret-benefits-deleted") });
          await onDataUpdated();
        } catch (err) {
          if (mountedRef.current && lockEpochRef.current === startEpoch) {
            handleError(err);
          }
        }
      } finally {
        deletingBenefitIdsRef.current.delete(id);
      }
    },
    [benefits, client, confirm, confirmBeforeDelete, editingBenefitId, handleError, onDataUpdated, pushToast, resetBenefitForm, t],
  );

  const buildBenefitMenuEntries = useCallback(
    (b: BenefitsRecordDto): ContextMenuEntry[] => {
      const entries: ContextMenuEntry[] = [
        {
          id: "edit",
          requiresWrite: true,
          label: t("ctx-edit"),
          onSelect: () => startEditBenefit(b),
        },
      ];
      if (b.login_url) {
        const url = b.login_url;
        entries.push({
          id: "open-login",
          label: t("ctx-open-login"),
          onSelect: () => handleOpenLogin(url),
        });
      }
      entries.push({
        id: "copy",
        label: t("ctx-copy"),
        onSelect: () => {
          void copyPlainText(`${b.program_name} (${b.person_name})`);
        },
      });
      entries.push({ id: "div-del", kind: "divider" });
      entries.push({
        id: "delete",
        requiresWrite: true,
        label: t("ctx-delete"),
        danger: true,
        onSelect: () => handleDeleteBenefit(b.id),
      });
      return entries;
    },
    [handleDeleteBenefit, handleOpenLogin, startEditBenefit, t],
  );

  const openBenefitContextMenu = useCallback(
    (e: ReactMouseEvent, b: BenefitsRecordDto) => {
      openContextMenu(e, buildBenefitMenuEntries(b));
    },
    [buildBenefitMenuEntries, openContextMenu],
  );

  const sheetBenefits = useMemo(() => {
    const sorted = [...filteredBenefits];
    const dir = sortDir === "asc" ? 1 : -1;
    sorted.sort((a, b) => {
      let cmp = 0;
      switch (sortCol) {
        case "program":
          cmp = compareStrings(a.program_name, b.program_name, collator);
          break;
        case "person":
          cmp = compareStrings(a.person_name, b.person_name, collator);
          break;
        case "username":
          cmp = compareStrings(a.login_username, b.login_username, collator);
          break;
        case "notes":
          cmp = compareStrings(a.notes, b.notes, collator);
          break;
      }
      if (cmp === 0) {
        cmp = compareStrings(a.program_name, b.program_name, collator);
      }
      return cmp * dir;
    });
    return sorted;
  }, [collator, filteredBenefits, sortCol, sortDir]);

  const buildBenefitsTsv = useCallback(
    () => {
      const keep = BENEFITS_TSV_COLUMN_IDS.map((colId) => cols.isVisible(colId));
      return {
        headers: [
          t("sheet-col-program"),
          t("sheet-col-person"),
          t("ret-benefits-login-user"),
          t("sheet-col-notes"),
        ].filter((_, index) => keep[index]),
        rows: sheetBenefits.map((b) =>
          [
            b.program_name,
            b.person_name,
            (b.login_username ?? "").trim() || dash,
            (b.notes ?? "").trim() || dash,
          ].filter((_, index) => keep[index]),
        ),
      };
    },
    [cols.isVisible, dash, sheetBenefits, t],
  );

  const renderFilteredEmptyState = () => (
    <EmptyState
      message={t("ben-filter-empty")}
      action={
        <button
          type="button"
          className="btn-sm btn-subtle"
          data-testid="benefits-clear-filters"
          onClick={clearAllFilters}
        >
          {t("ben-clear-filters")}
        </button>
      }
    />
  );

  const quickSearch = viewMode !== "spreadsheet" && (
    <div className="register-quick-search-wrap">
      <input
        type="search"
        className={
          searchQuery
            ? "register-quick-search-input register-quick-search-input--has-clear"
            : "register-quick-search-input"
        }
        value={searchQuery}
        placeholder={t("ben-search-placeholder")}
        aria-label={t("ben-search-placeholder")}
        data-testid="benefits-search"
        data-screen-filter-input="true"
        onChange={(e) => setSearchQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Escape" && searchQuery) {
            e.preventDefault();
            e.stopPropagation();
            setSearchQuery("");
          }
        }}
      />
      {searchQuery && (
        <button
          type="button"
          className="register-quick-search-clear"
          aria-label={t("ben-search-clear")}
          title={t("ben-search-clear")}
          data-testid="benefits-search-clear"
          onClick={() => setSearchQuery("")}
        >
          &times;
        </button>
      )}
    </div>
  );

  useReportGlobalPersonCounts(benefits.length, personCounts);

  return (
    <section className="screen-shell screen-shell--fixed" data-testid="benefits-screen">
      <ScreenHeader
        collapsible
        compactSummary={
          <>
            <span className="tag-badge">{t("register-row-count", { count: filteredBenefits.length })}</span>
            <span className="tag-badge">{activePeople.find((person) => person.id === filterPersonId)?.preferred_name ?? t("register-person-all")}</span>
          </>
        }
        title={t("ben-title")}
        subtitle={t("ben-subtitle")}
        actions={
          <div className="row-wrap">
            <CollapsibleHeaderSection>
              <span className="tag-badge" data-testid="benefits-row-count">
                {t("register-row-count", { count: filteredBenefits.length })}
              </span>
            </CollapsibleHeaderSection>
            {onChangeViewMode && (
              <ViewModeToggle
                mode={viewMode}
                onChange={onChangeViewMode}
                testId="benefits-view-mode"
              />
            )}
          </div>
        }
      />

      <StatusBanner banner={banner} onDismiss={() => setBanner(null)} testId="benefits-banner" />

      <CollapsibleHeaderSection>
        <section
          className="kpi-strip"
          aria-label={t("ben-kpi-aria")}
          data-testid="benefits-kpi-strip"
        >
          <div className="kpi-card" data-testid="benefits-kpi-total">
            <div className="kpi-card-header">
              <span className="kpi-card-label">{t("ben-kpi-total")}</span>
            </div>
            <div className="kpi-card-value mono-num" data-testid="benefits-kpi-total-value">
              {kpiMetrics.totalBenefits}
            </div>
            <div className="kpi-card-sub">
              {hasActiveFilters
                ? t("ben-kpi-total-sub", {
                    visible: filteredBenefits.length,
                    total: benefits.length,
                  })
                : t("ben-kpi-total-all")}
            </div>
          </div>

          <div className="kpi-card kpi-card--info" data-testid="benefits-kpi-people">
            <div className="kpi-card-header">
              <span className="kpi-card-label">{t("ben-kpi-people")}</span>
            </div>
            <div className="kpi-card-value mono-num" data-testid="benefits-kpi-people-value">
              {kpiMetrics.coveredPeopleCount}
            </div>
            <div className="kpi-card-sub">
              {t("ben-kpi-people-sub", { total: activePeople.length })}
            </div>
          </div>

          <div
            className={
              kpiMetrics.totalBenefits > 0 && kpiMetrics.missingPortalUrlCount === 0
                ? "kpi-card kpi-card--fresh"
                : "kpi-card"
            }
            data-testid="benefits-kpi-portals"
          >
            <div className="kpi-card-header">
              <span className="kpi-card-label">{t("ben-kpi-portals")}</span>
            </div>
            <div className="kpi-card-value mono-num" data-testid="benefits-kpi-portals-value">
              {kpiMetrics.withPortalUrlCount}
            </div>
            <div className="kpi-card-sub">
              {kpiMetrics.totalBenefits > 0 && kpiMetrics.missingPortalUrlCount === 0
                ? t("ben-kpi-portals-all")
                : t("ben-kpi-portals-missing", { count: kpiMetrics.missingPortalUrlCount })}
            </div>
          </div>

          <div
            className={
              kpiMetrics.totalBenefits > 0 && kpiMetrics.loginReadyCount === kpiMetrics.totalBenefits
                ? "kpi-card kpi-card--fresh"
                : "kpi-card"
            }
            data-testid="benefits-kpi-login-ready"
          >
            <div className="kpi-card-header">
              <span className="kpi-card-label">{t("ben-kpi-login-ready")}</span>
            </div>
            <div className="kpi-card-value mono-num" data-testid="benefits-kpi-login-ready-value">
              {kpiMetrics.loginReadyCount}
            </div>
            <div className="kpi-card-sub">
              {t("ben-kpi-login-ready-sub", { count: kpiMetrics.withUsernameCount })}
            </div>
          </div>
        </section>

        <div className="screen-filter-bar" data-testid="benefits-filter-bar">
          {!globalPersonFilter?.hideLocalPersonFilter && activePeople.length > 0 && (
            <PersonFilterBar
              people={activePeople}
              selectedPersonId={filterPersonId}
              allLabel={t("ag-filter-person-all")}
              ariaLabel={t("ag-filter-person-all")}
              testId="benefits-person-filter"
              toggleOffOnReselect={true}
              totalCount={benefits.length}
              countsByPersonId={personCounts}
              onSelectPerson={setFilterPersonId}
            />
          )}

          {!headerCollapsed && quickSearch}
        </div>
      </CollapsibleHeaderSection>

      {headerCollapsed && quickSearch && (
        <div className="screen-filter-bar" data-testid="benefits-collapsed-search-bar">
          {quickSearch}
        </div>
      )}

      <div className="investments-layout">
        <section
          className="investments-list"
          aria-label={t("ben-title")}
          data-testid="benefits-list"
        >
          {benefits.length === 0 ? (
            <EmptyState message={t("ret-benefits-empty")} />
          ) : viewMode === "spreadsheet" ? (
            <div className="spreadsheet-section" data-testid="benefits-spreadsheet">
              <SpreadsheetToolbar
                query={searchQuery}
                onQueryChange={setSearchQuery}
                rowCount={sheetBenefits.length}
                totalCount={benefits.length}
                onCopyTsv={buildBenefitsTsv}
                testId="benefits-sheet-toolbar"
              >
                {cols.button}
              </SpreadsheetToolbar>
              {cols.panel}
              {filteredBenefits.length === 0 ? renderFilteredEmptyState() : (
                <SpreadsheetScrollFrame>
                  <table className="spreadsheet-table" data-spreadsheet-table="benefits">
                    <thead>
                      <tr onContextMenu={cols.onHeaderContextMenu}>
                        {cols.visibleIds.map((colId) => {
                          switch (colId) {
                            case "program":
                              return (
                                <SortableHeader
                                  key={colId}
                                  column="program"
                                  label={t("sheet-col-program")}
                                  activeCol={sortCol}
                                  direction={sortDir}
                                  onSort={toggleSort}
                                  className="spreadsheet-col-sticky"
                                />
                              );
                            case "person":
                              return (
                                <SortableHeader
                                  key={colId}
                                  column="person"
                                  label={t("sheet-col-person")}
                                  activeCol={sortCol}
                                  direction={sortDir}
                                  onSort={toggleSort}
                                />
                              );
                            case "username":
                              return (
                                <SortableHeader
                                  key={colId}
                                  column="username"
                                  label={t("ret-benefits-login-user")}
                                  activeCol={sortCol}
                                  direction={sortDir}
                                  onSort={toggleSort}
                                />
                              );
                            case "notes":
                              return (
                                <SortableHeader
                                  key={colId}
                                  column="notes"
                                  label={t("sheet-col-notes")}
                                  activeCol={sortCol}
                                  direction={sortDir}
                                  onSort={toggleSort}
                                />
                              );
                            case "actions":
                              return (
                                <th key={colId} scope="col" className="spreadsheet-th--actions">
                                  {t("sheet-col-actions")}
                                </th>
                              );
                            default:
                              return null;
                          }
                        })}
                      </tr>
                    </thead>
                    <tbody>
                      {sheetBenefits.map((b) => {
                        const usernameKey = `sheet-user-${b.id}`;
                        const urlKey = `sheet-url-${b.id}`;
                        const trimmedUsername = b.login_username?.trim() ?? "";
                        const trimmedUrl = b.login_url?.trim() ?? "";
                        return (
                          <tr
                            key={b.id}
                            className="spreadsheet-row"
                            data-testid={`benefit-row-${b.id}`}
                            data-search-record={`benefits_record:${b.id}`}
                            onContextMenu={(e) => openBenefitContextMenu(e, b)}
                          >
                            {cols.visibleIds.map((colId) => {
                              switch (colId) {
                                case "program":
                                  return (
                                    <td key={colId} className="spreadsheet-col-sticky spreadsheet-cell-name">
                                      <LedgerWriteButton
                                        type="button"
                                        className="spreadsheet-link-btn"
                                        onClick={() => startEditBenefit(b)}
                                      >
                                        <span className="spreadsheet-name-text">{b.program_name}</span>
                                      </LedgerWriteButton>
                                    </td>
                                  );
                                case "person":
                                  return (
                                    <td key={colId} className="spreadsheet-cell-nowrap">{b.person_name}</td>
                                  );
                                case "username":
                                  return (
                                    <td key={colId} className="spreadsheet-cell-nowrap mono-num">
                                      {trimmedUsername ? (
                                        <button
                                          type="button"
                                          className={
                                            copiedKey === usernameKey
                                              ? "last4-copy-pill last4-copy-pill--compact last4-copy-pill--copied mono-num"
                                              : "last4-copy-pill last4-copy-pill--compact mono-num"
                                          }
                                          aria-label={t("ben-copy-username-aria", { name: b.program_name })}
                                          title={t("ben-copy-username-aria", { name: b.program_name })}
                                          data-testid={`benefit-sheet-copy-username-${b.id}`}
                                          onClick={() =>
                                            void handleCopyNonSecret(
                                              usernameKey,
                                              trimmedUsername,
                                              t("ben-copied-username", { name: b.program_name }),
                                            )
                                          }
                                        >
                                          {copiedKey === usernameKey ? t("ben-copied-pill") : trimmedUsername}
                                        </button>
                                      ) : (
                                        <span className="spreadsheet-muted">{dash}</span>
                                      )}
                                    </td>
                                  );
                                case "notes":
                                  return (
                                    <td key={colId} className="spreadsheet-cell-truncate" title={b.notes ?? undefined}>
                                      {b.notes?.trim() || <span className="spreadsheet-muted">{dash}</span>}
                                    </td>
                                  );
                                case "actions":
                                  return (
                                    <td key={colId} className="spreadsheet-td--actions">
                                      <div className="spreadsheet-action-group">
                                        {trimmedUrl && (
                                          <button
                                            type="button"
                                            className="spreadsheet-action-btn"
                                            onClick={() => void handleOpenLogin(trimmedUrl)}
                                          >
                                            {t("register-open-login")}
                                          </button>
                                        )}
                                        {trimmedUrl && (
                                          <button
                                            type="button"
                                            className="spreadsheet-action-btn"
                                            aria-label={t("ben-copy-url-aria", { name: b.program_name })}
                                            data-testid={`benefit-sheet-copy-url-${b.id}`}
                                            onClick={() =>
                                              void handleCopyNonSecret(
                                                urlKey,
                                                trimmedUrl,
                                                t("ben-copied-url", { name: b.program_name }),
                                              )
                                            }
                                          >
                                            {copiedKey === urlKey
                                              ? t("ben-copied-pill")
                                              : t("ben-copy-url-label")}
                                          </button>
                                        )}
                                        <LedgerWriteButton
                                          type="button"
                                          className="spreadsheet-action-btn"
                                          onClick={() => startEditBenefit(b)}
                                        >
                                          {t("ret-benefits-edit")}
                                        </LedgerWriteButton>
                                        <LedgerWriteButton
                                          type="button"
                                          className="spreadsheet-action-btn spreadsheet-action-btn--danger"
                                          onClick={() => void handleDeleteBenefit(b.id)}
                                        >
                                          {t("ret-benefits-delete")}
                                        </LedgerWriteButton>
                                        <button
                                          type="button"
                                          className="spreadsheet-action-btn spreadsheet-action-btn--icon"
                                          title={t("sheet-more-actions")}
                                          aria-label={`${b.program_name} ${t("sheet-more-actions")}`}
                                          aria-haspopup="menu"
                                          data-testid={`benefit-sheet-more-${b.id}`}
                                          onClick={(e) =>
                                            openMenuAtElement(e.currentTarget, buildBenefitMenuEntries(b))
                                          }
                                        >
                                          ⋯
                                        </button>
                                      </div>
                                    </td>
                                  );
                                default:
                                  return null;
                              }
                            })}
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </SpreadsheetScrollFrame>
              )}
            </div>
          ) : filteredBenefits.length === 0 ? (
            renderFilteredEmptyState()
          ) : (
            filteredBenefits.map((b) => {
              const usernameKey = `box-user-${b.id}`;
              const urlKey = `box-url-${b.id}`;
              const trimmedUsername = b.login_username?.trim() ?? "";
              const trimmedUrl = b.login_url?.trim() ?? "";
              return (
                <article
                  key={b.id}
                  className="inv-card"
                  data-testid={`benefit-row-${b.id}`}
                  data-search-record={`benefits_record:${b.id}`}
                  onContextMenu={(e) => openBenefitContextMenu(e, b)}
                >
                  <div className="inv-card-header">
                    <div className="review-card-title-row">
                      <strong>{b.program_name}</strong>
                      <span className="tag-badge">{b.person_name}</span>
                      {trimmedUsername && (
                        <button
                          type="button"
                          className={
                            copiedKey === usernameKey
                              ? "last4-copy-pill last4-copy-pill--copied mono-num"
                              : "last4-copy-pill mono-num"
                          }
                          aria-label={t("ben-copy-username-aria", { name: b.program_name })}
                          title={t("ben-copy-username-aria", { name: b.program_name })}
                          data-testid={`benefit-copy-username-${b.id}`}
                          onClick={() =>
                            void handleCopyNonSecret(
                              usernameKey,
                              trimmedUsername,
                              t("ben-copied-username", { name: b.program_name }),
                            )
                          }
                        >
                          {copiedKey === usernameKey ? t("ben-copied-pill") : trimmedUsername}
                        </button>
                      )}
                      {trimmedUrl && (
                        <button
                          type="button"
                          className={
                            copiedKey === urlKey
                              ? "last4-copy-pill last4-copy-pill--copied"
                              : "last4-copy-pill"
                          }
                          aria-label={t("ben-copy-url-aria", { name: b.program_name })}
                          title={trimmedUrl}
                          data-testid={`benefit-copy-url-${b.id}`}
                          onClick={() =>
                            void handleCopyNonSecret(
                              urlKey,
                              trimmedUrl,
                              t("ben-copied-url", { name: b.program_name }),
                            )
                          }
                        >
                          {copiedKey === urlKey ? t("ben-copied-pill") : t("ben-copy-url-label")}
                        </button>
                      )}
                    </div>
                    <div className="btn-row">
                      {trimmedUrl && (
                        <button
                          type="button"
                          className="btn-sm btn-subtle"
                          onClick={() => void handleOpenLogin(trimmedUrl)}
                        >
                          {t("register-open-login")}
                        </button>
                      )}
                      <LedgerWriteButton
                        type="button"
                        className="btn-sm"
                        onClick={() => startEditBenefit(b)}
                      >
                        {t("ret-benefits-edit")}
                      </LedgerWriteButton>
                      <LedgerWriteButton
                        type="button"
                        className="btn-sm btn-danger"
                        onClick={() => void handleDeleteBenefit(b.id)}
                      >
                        {t("ret-benefits-delete")}
                      </LedgerWriteButton>
                    </div>
                  </div>
                  {b.notes && <div className="field-hint">{b.notes}</div>}
                </article>
              );
            })
          )}
        </section>

        <aside
          className="quotes-panel"
          data-testid="benefits-panel"
          onKeyDownCapture={(e) => {
            if (e.key === "Escape" && editingBenefitId !== null && !formRef.current?.contains(e.target as Node)) {
              e.stopPropagation();
            }
          }}
        >
          <CollapsibleFormCard
            title={editingBenefitId !== null ? t("ben-form-edit-title") : t("ret-benefits-title")}
            toggleLabel={isFormExpanded ? t("ben-form-toggle-hide") : t("ben-form-toggle-add")}
            badgeText={editingBenefitId !== null ? t("collapsible-editing-badge") : undefined}
            expanded={isFormExpanded}
            onExpandedChange={handleFormExpandedChange}
            testId="benefits-form-card"
            toggleTestId="benefits-form-toggle"
            lockEpoch={lockEpoch}
            autoFocusFirstInput={true}
          >
            <div className="field-hint">{t("ret-benefits-subtitle")}</div>

            {activePeople.length > 0 && (
              <LedgerWriteForm
                ref={formRef}
                className="form-grid"
                onSubmit={(e) => {
                  e.preventDefault();
                  void submitBenefit();
                }}
                onKeyDown={(e) => {
                  if (e.key === "Escape" && editingBenefitId !== null) {
                    e.preventDefault();
                    e.stopPropagation();
                    resetBenefitForm();
                    if (benefits.length > 0) setUserFormExpanded(false);
                    e.currentTarget.closest(".collapsible-form-card")
                      ?.querySelector<HTMLButtonElement>('[data-testid="benefits-form-toggle"]')?.focus();
                  } else if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
                    e.preventDefault();
                    e.stopPropagation();
                    void submitBenefit();
                  }
                }}
              >
                <label className="field">
                  <span className="field-label">{t("ret-benefits-person")}</span>
                  <select
                    aria-label={t("ret-benefits-person")}
                    value={benefitPersonId}
                    onChange={(e) => setBenefitPersonId(Number(e.target.value))}
                  >
                    {activePeople.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.preferred_name}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="field">
                  <span className="field-label">{t("ret-benefits-program")}</span>
                  <input
                    type="text"
                    ref={programInputRef}
                    required
                    aria-label={t("ret-benefits-program")}
                    value={benefitProgram}
                    onChange={(e) => setBenefitProgram(e.target.value)}
                  />
                </label>

                <div className="form-grid-2">
                  <label className="field">
                    <span className="field-label">{t("ret-benefits-login-url")}</span>
                    <input
                      type="url"
                      aria-label={t("ret-benefits-login-url")}
                      value={benefitLoginUrl}
                      onChange={(e) => setBenefitLoginUrl(e.target.value)}
                    />
                  </label>
                  <label className="field">
                    <span className="field-label">{t("ret-benefits-login-user")}</span>
                    <input
                      type="text"
                      aria-label={t("ret-benefits-login-user")}
                      value={benefitLoginUser}
                      onChange={(e) => setBenefitLoginUser(e.target.value)}
                    />
                  </label>
                </div>

                <label className="field">
                  <span className="field-label">{t("ret-benefits-notes")}</span>
                  <textarea
                    rows={3}
                    aria-label={t("ret-benefits-notes")}
                    value={benefitNotes}
                    onChange={(e) => setBenefitNotes(e.target.value)}
                  />
                </label>

                <div className="btn-row">
                  {editingBenefitId !== null && (
                    <button
                      type="button"
                      className="btn-sm btn-subtle"
                      disabled={benefitBusy}
                      onClick={() => {
                        resetBenefitForm();
                        if (benefits.length > 0) {
                          setUserFormExpanded(false);
                        }
                      }}
                    >
                      {t("dialog-cancel")}
                    </button>
                  )}
                  <button
                    type="submit"
                    className="btn-primary btn-sm"
                    disabled={benefitBusy || !benefitProgram.trim()}
                    aria-busy={benefitBusy || undefined}
                  >
                    {editingBenefitId !== null ? t("ret-benefits-save") : t("ret-benefits-add")}
                  </button>
                </div>
              </LedgerWriteForm>
            )}
          </CollapsibleFormCard>
        </aside>
      </div>
    </section>
  );
});
