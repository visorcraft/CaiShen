import { LedgerWriteButton, LedgerWriteInput, LedgerWriteSelect } from "./LedgerWriteControls";
import { useSearchTarget } from "@/hooks/useSearchTarget";
import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { EMPTY_EDUCATION_OVERVIEW } from "@/hooks/appDefaults";
import { useI18n } from "@/i18n/I18nProvider";
import { defaultCurrencyScale } from "@/i18n/format";
import type { CaiShenClient } from "@/ipc/client";
import { beginEditorSecretLoad } from "./revealEditorSecrets";
import type {
  AccountRowDto,
  EducationCourseDto,
  EducationOverviewDto,
  PersonDto,
  RetirementEducationRowDto,
  RetirementEducationViewDto,
  SignupBonusViewDto,
  ViewMode,
} from "@/ipc/types";
import { AccountNotesBox } from "./AccountNotesBox";
import { BeneficiariesEditor, type BeneficiaryDraftRow } from "./BeneficiariesEditor";
import {
  EducationCoursesFilterBar,
  filterEducationCourses,
  type CourseStatusFilter,
} from "./EducationCoursesFilterBar";
import { EducationCoursesSection } from "./EducationCoursesSection";
import {
  EducationFundingBreakdownBar,
  type EducationFundingSourceFilter,
} from "./EducationFundingBreakdownBar";
import { EducationDegreeProgressBar } from "./EducationProgressAndFilters";
import { EducationStudentKpiStrip, computeEducationStudentKpis } from "./EducationStudentKpiStrip";
import { EmptyState } from "./EmptyState";
import { FooterAndSnapshot } from "./FooterAndSnapshot";
import { HideZeroToggleChip } from "./HideZeroToggleChip";
import { MaskedMoneyValue } from "./MaskedValue";
import { PasswordInput } from "./PasswordInput";
import { useGlobalPersonFilter, useReportGlobalPersonCounts } from "@/hooks/useGlobalPersonFilter";
import { PersonFilterBar } from "./PersonFilterBar";
import { computeFilteredFooter } from "./RegisterGrid";
import { CollapsibleHeaderSection, HeaderSummaryAmount, ScreenHeader, useScreenChrome, withScreenChrome } from "./ScreenHeader";
import { SecretFieldControl } from "./SecretFieldControl";
import { SignupBonusPanel } from "./SignupBonusPanel";
import { StalenessBadge, localizeBucket, localizeKind } from "./StalenessBadge";
import { StatusBanner, type BannerMessage } from "./StatusBanner";
import {
  ClosedBadge,
  StatusFilterBar,
  computeStatusCounts,
  filterNeedsClosedRows,
  isClosedOnDate,
  matchesStatusFilter,
  type AccountStatusFilter,
} from "./StatusFilterBar";
import { TabBar } from "./TabBar";
import { useConfirmDialog } from "./ConfirmDialog";
import { useToast } from "./ToastProvider";
import {
  bpsToEditablePercent,
  isZeroMinorBalance,
  ownerAccentColor,
  parsePercentToBps,
} from "./formHelpers";
import {
  EducationCoursesSpreadsheet,
  RetirementSpreadsheet,
  ViewModeToggle,
} from "./spreadsheet";
import {
  closeInlineAccount,
  confirmInlineAccountUnchanged,
  reopenInlineAccount,
  saveInlineAccountBalance,
  saveInlineAccountLoginUrl,
} from "./spreadsheet/sheetActions";
import { buildAccountContextMenuEntries, useContextMenu } from "./ContextMenu";
import { useScreenActions } from "./useScreenActions";
import { useSecretActions } from "./useSecretActions";

interface DetailDraft {
  custodian_person_id: string;
  accepts_employer_contributions: boolean;
  account_number: string;
  last4: string;
  clear_account_number: boolean;
}

function buildDetailDrafts(
  rows: readonly RetirementEducationRowDto[],
  prev?: Record<number, DetailDraft>,
): Record<number, DetailDraft> {
  const next: Record<number, DetailDraft> = {};
  for (const row of rows) {
    next[row.account.id] =
      prev && row.account.id in prev
        ? prev[row.account.id]!
        : {
            custodian_person_id:
              row.custodian_person_id != null ? String(row.custodian_person_id) : "",
            accepts_employer_contributions: row.accepts_employer_contributions,
            account_number: row.account_number ?? row.account.account_number ?? "",
            last4: row.account.last4 ?? "",
            clear_account_number: false,
          };
  }
  return next;
}

function buildBeneficiaryDrafts(
  rows: readonly RetirementEducationRowDto[],
  prev?: Record<number, BeneficiaryDraftRow[]>,
): Record<number, BeneficiaryDraftRow[]> {
  const next: Record<number, BeneficiaryDraftRow[]> = {};
  for (const row of rows) {
    next[row.account.id] =
      prev && row.account.id in prev
        ? prev[row.account.id]!
        : row.beneficiaries.map((b) => ({
            person_id: b.person_id,
            percent: bpsToEditablePercent(b.percent_bps),
          }));
  }
  return next;
}

export interface EducationScreenProps {
  client: CaiShenClient;
  view: RetirementEducationViewDto;
  people: PersonDto[];
  allAccounts?: AccountRowDto[];
  educationOverview?: EducationOverviewDto;
  signupBonuses?: readonly SignupBonusViewDto[];
  statusFilter?: AccountStatusFilter;
  onStatusFilterChange?: (next: AccountStatusFilter) => void;
  viewMode?: ViewMode;
  onChangeViewMode?: (next: ViewMode) => void;
  maskAmounts?: boolean;
  enterAdvancesRow?: boolean;
  confirmBeforeDelete?: boolean;
  readOnly?: boolean;
  onToggleShowZeroBalances?: (nextShowZero: boolean) => void;
  showZeroBalances?: boolean;
  today?: string;
  lockEpoch: number;
  reportingCurrency: string;
  reportingScale: number;
  onDataUpdated: () => Promise<void>;
  onLockedError: () => void;
  onSelectRow: (row: AccountRowDto) => void;
}

export const EducationScreen = withScreenChrome(function EducationScreen({
  client,
  view,
  people,
  allAccounts = [],
  educationOverview = EMPTY_EDUCATION_OVERVIEW,
  signupBonuses = [],
  statusFilter,
  onStatusFilterChange,
  viewMode = "boxes",
  onChangeViewMode,
  maskAmounts = false,
  enterAdvancesRow = true,
  confirmBeforeDelete = true,
  readOnly = false,
  onToggleShowZeroBalances,
  showZeroBalances = true,
  today = "",
  lockEpoch,
  reportingCurrency,
  reportingScale,
  onDataUpdated,
  onLockedError,
  onSelectRow,
}: EducationScreenProps) {
  const { t, formatMoney, formatDate, formatError } = useI18n();
  const { onAddAccount } = useScreenChrome();
  const { confirm } = useConfirmDialog();
  const { pushToast, getToastEpoch } = useToast();
  const { openContextMenu } = useContextMenu();
  const activePeople = useMemo(() => people.filter((p) => !p.archived), [people]);
  const searchTable = useSearchTarget()?.table;
  const [tab, setTab] = useState<"accounts" | "school">(searchTable?.startsWith("education_") ? "school" : "accounts");
  const globalPersonFilter = useGlobalPersonFilter();
  const [localPersonId, setLocalPersonId] = useState<number | null>(null);
  const selectedPersonId = globalPersonFilter ? globalPersonFilter.selectedPersonId : localPersonId;
  const setSelectedPersonId = globalPersonFilter?.setSelectedPersonId ?? setLocalPersonId;
  const [courseStatusFilter, setCourseStatusFilter] = useState<CourseStatusFilter>("all");
  const [courseTermFilter, setCourseTermFilter] = useState<string | null>(null);
  const [courseSearchQuery, setCourseSearchQuery] = useState("");
  const [editCourseRequest, setEditCourseRequest] = useState<{
    course: EducationCourseDto;
    nonce: number;
  } | null>(null);
  const [fundingKindFilter, setFundingKindFilter] =
    useState<EducationFundingSourceFilter>("all");
  const [prevLockEpoch, setPrevLockEpoch] = useState(lockEpoch);
  const [localStatusFilter, setLocalStatusFilter] = useState<AccountStatusFilter>("open");
  const effectiveStatusFilter = statusFilter ?? localStatusFilter;
  const handleStatusFilterChange = onStatusFilterChange ?? setLocalStatusFilter;
  const [banner, setBanner] = useState<BannerMessage | null>(null);
  const mountedRef = useRef(true);
  const lockEpochRef = useRef(lockEpoch);
  lockEpochRef.current = lockEpoch;
  const deletingCourseIdsRef = useRef<Set<number>>(new Set());
  const busyBeneficiaryIdsRef = useRef<Set<number>>(new Set());

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const { handleError, openExternalUrl: handleOpenLogin } = useScreenActions({
    client,
    onLockedError,
    onBanner: setBanner,
    onConflict: onDataUpdated,
  });
  const secretActions = useSecretActions({
    client,
    lockEpoch,
    onLockedError,
    onNotice: setBanner,
  });

  const educationRows = useMemo(
    () => view.rows.filter((row) => row.account.kind === "education"),
    [view.rows],
  );
  const [localShowZeroOverride, setLocalShowZeroOverride] = useState<{
    epoch: number;
    propValue: boolean;
    value: boolean;
  } | null>(null);
  if (localShowZeroOverride && (onToggleShowZeroBalances || localShowZeroOverride.propValue !== showZeroBalances)) {
    setLocalShowZeroOverride(null);
  }
  const effectiveShowZeroBalances = localShowZeroOverride?.epoch === lockEpoch
    ? localShowZeroOverride.value
    : showZeroBalances;
  const handleToggleShowZeroBalances = (next: boolean) => {
    if (onToggleShowZeroBalances) {
      onToggleShowZeroBalances(next);
    } else {
      setLocalShowZeroOverride({ epoch: lockEpoch, propValue: showZeroBalances, value: next });
    }
  };
  const educationRowsBeforePersonFilter = useMemo(
    () =>
      educationRows.filter((row) => {
        if (
          !matchesStatusFilter(isClosedOnDate(row.account.closed_on, today), effectiveStatusFilter)
        ) {
          return false;
        }
        if (!effectiveShowZeroBalances && isZeroMinorBalance(row.account.balance_minor)) {
          return false;
        }
        return true;
      }),
    [educationRows, effectiveStatusFilter, effectiveShowZeroBalances, today],
  );
  const educationStatusCounts = useMemo(
    () =>
      computeStatusCounts(
        educationRows.filter((row) => effectiveShowZeroBalances || !isZeroMinorBalance(row.account.balance_minor)),
        (row) => isClosedOnDate(row.account.closed_on, today),
        effectiveStatusFilter,
        filterNeedsClosedRows(effectiveStatusFilter),
      ),
    [educationRows, effectiveStatusFilter, effectiveShowZeroBalances, today],
  );
  const educationAccountCountsByPerson = useMemo(() => {
    const counts = new Map<number, number>();
    for (const row of educationRowsBeforePersonFilter) {
      const matchedIds = new Set<number>(row.account.owner_ids);
      for (const b of row.beneficiaries) {
        matchedIds.add(b.person_id);
      }
      for (const id of matchedIds) {
        counts.set(id, (counts.get(id) ?? 0) + 1);
      }
    }
    return counts;
  }, [educationRowsBeforePersonFilter]);
  const kpiEducationRows = useMemo(
    () =>
      selectedPersonId === null
        ? educationRows
        : educationRows.filter(
            (row) =>
              row.account.owner_ids.includes(selectedPersonId) ||
              row.beneficiaries.some((b) => b.person_id === selectedPersonId),
          ),
    [educationRows, selectedPersonId],
  );
  const kpiCourses = useMemo(
    () =>
      selectedPersonId === null
        ? educationOverview.courses
        : educationOverview.courses.filter((c) => c.person_id === selectedPersonId),
    [educationOverview.courses, selectedPersonId],
  );
  const filteredCourses = useMemo(
    () =>
      filterEducationCourses(
        kpiCourses,
        courseStatusFilter,
        courseSearchQuery,
        courseTermFilter,
      ),
    [kpiCourses, courseStatusFilter, courseSearchQuery, courseTermFilter],
  );
  const hasActiveCourseFilters =
    courseStatusFilter !== "all" ||
    courseTermFilter !== null ||
    courseSearchQuery.trim().length > 0;
  const clearCourseFilters = () => {
    setCourseStatusFilter("all");
    setCourseTermFilter(null);
    setCourseSearchQuery("");
  };
  const kpiFunding = useMemo(
    () =>
      selectedPersonId === null
        ? educationOverview.funding
        : educationOverview.funding.filter((f) => f.person_id === selectedPersonId),
    [educationOverview.funding, selectedPersonId],
  );
  const displayedRows = useMemo(
    () =>
      kpiEducationRows.filter((row) => {
        if (!matchesStatusFilter(isClosedOnDate(row.account.closed_on, today), effectiveStatusFilter)) {
          return false;
        }
        if (!effectiveShowZeroBalances && isZeroMinorBalance(row.account.balance_minor)) {
          return false;
        }
        return true;
      }),
    [kpiEducationRows, effectiveStatusFilter, effectiveShowZeroBalances, today],
  );

  const hiddenZeroCount = effectiveShowZeroBalances ? 0 : kpiEducationRows.filter((row) =>
    matchesStatusFilter(isClosedOnDate(row.account.closed_on, today), effectiveStatusFilter) &&
    isZeroMinorBalance(row.account.balance_minor)
  ).length;

  const [detailDrafts, setDetailDrafts] = useState<Record<number, DetailDraft>>(() =>
    buildDetailDrafts(educationRows),
  );
  const [beneficiaryDrafts, setBeneficiaryDrafts] = useState<Record<number, BeneficiaryDraftRow[]>>(
    () => buildBeneficiaryDrafts(educationRows),
  );
  const [busyAccountId, setBusyAccountId] = useState<number | null>(null);
  if (prevLockEpoch !== lockEpoch) {
    setPrevLockEpoch(lockEpoch);
    setDetailDrafts(buildDetailDrafts(educationRows));
    setBeneficiaryDrafts(buildBeneficiaryDrafts(educationRows));
    setBusyAccountId(null);
    setLocalShowZeroOverride(null);
    busyBeneficiaryIdsRef.current.clear();
    setLocalPersonId(null);
    setCourseStatusFilter("all");
    setCourseTermFilter(null);
    setCourseSearchQuery("");
    setEditCourseRequest(null);
    setFundingKindFilter("all");
    setBanner(null);
  }

  const prevRowsRef = useRef(educationRows);
  const eduAccountSecretGen = useRef(0);
  const onLockedErrorRef = useRef(onLockedError);
  onLockedErrorRef.current = onLockedError;

  useEffect(() => {
    if (prevRowsRef.current === educationRows) {
      return;
    }
    prevRowsRef.current = educationRows;
    setDetailDrafts((prev) => buildDetailDrafts(educationRows, prev));
    setBeneficiaryDrafts((prev) => buildBeneficiaryDrafts(educationRows, prev));
  }, [educationRows]);

  useEffect(() => {
    const requests = educationRows.flatMap((row) => {
      const stored = (row.account_number ?? row.account.account_number ?? "").trim();
      if (stored || !row.has_account_number) return [];
      return [
        {
          entity: "retirement_education_detail" as const,
          id: row.account.id,
          field: "account_number",
          key: String(row.account.id),
        },
      ];
    });
    beginEditorSecretLoad(client, requests, {
      generation: eduAccountSecretGen,
      epoch: lockEpochRef,
      onLocked: () => onLockedErrorRef.current(),
      apply: (values) => {
        setDetailDrafts((prev) => {
          let changed = false;
          const next = { ...prev };
          for (const [id, number] of Object.entries(values)) {
            const draft = next[Number(id)];
            if (!draft || draft.account_number !== "" || draft.clear_account_number) continue;
            next[Number(id)] = { ...draft, account_number: number };
            changed = true;
          }
          return changed ? next : prev;
        });
      },
    });
  }, [client, educationRows, lockEpoch]);

  const handleSaveDetail = async (row: RetirementEducationRowDto) => {
    if (readOnly) return;
    const epochAtStart = lockEpochRef.current;
    const draft = detailDrafts[row.account.id];
    if (!draft) return;
    setBusyAccountId(row.account.id);
    setBanner(null);
    try {
      await client.setRetirementEducationDetail({
        account_id: row.account.id,
        account_number: draft.account_number.trim() || null,
        clear_account_number: draft.clear_account_number,
        last4: draft.last4.trim() || null,
        custodian_person_id: draft.custodian_person_id ? Number(draft.custodian_person_id) : null,
        accepts_employer_contributions: draft.accepts_employer_contributions,
      });
      if (!mountedRef.current || lockEpochRef.current !== epochAtStart) return;
      setDetailDrafts((prev) => {
        const next = { ...prev };
        delete next[row.account.id];
        return next;
      });
      secretActions.hide({
        entity: "retirement_education_detail",
        id: row.account.id,
        field: "account_number",
      });
      pushToast({ kind: "success", text: t("ret-detail-saved", { name: row.account.name }) });
      await onDataUpdated();
    } catch (err) {
      if (mountedRef.current && lockEpochRef.current === epochAtStart) handleError(err);
    } finally {
      if (mountedRef.current && lockEpochRef.current === epochAtStart) setBusyAccountId(null);
    }
  };

  const handleSaveBeneficiaries = async (row: RetirementEducationRowDto) => {
    if (readOnly || busyBeneficiaryIdsRef.current.has(row.account.id) || busyAccountId === row.account.id) {
      return;
    }
    const rows = beneficiaryDrafts[row.account.id] ?? [];
    const parsed = [];
    for (const item of rows) {
      const bps = parsePercentToBps(item.percent);
      if (bps !== null && Number.isNaN(bps)) {
        setBanner({ kind: "error", text: formatError("invalid_constraint") });
        return;
      }
      parsed.push({ person_id: item.person_id, percent_bps: bps });
    }
    const epochAtStart = lockEpochRef.current;
    busyBeneficiaryIdsRef.current.add(row.account.id);
    setBusyAccountId(row.account.id);
    setBanner(null);
    try {
      await client.setAccountBeneficiaries({
        account_id: row.account.id,
        beneficiaries: parsed,
      });
      if (!mountedRef.current || lockEpochRef.current !== epochAtStart) {
        return;
      }
      setBeneficiaryDrafts((prev) => {
        const next = { ...prev };
        delete next[row.account.id];
        return next;
      });
      setBanner({
        kind: "success",
        text: t("ret-beneficiaries-saved", { name: row.account.name }),
      });
      await onDataUpdated();
    } catch (err) {
      if (mountedRef.current && lockEpochRef.current === epochAtStart) {
        handleError(err);
      }
    } finally {
      if (mountedRef.current && lockEpochRef.current === epochAtStart) {
        busyBeneficiaryIdsRef.current.delete(row.account.id);
        setBusyAccountId((current) => (current === row.account.id ? null : current));
      }
    }
  };

  const accountRows = useMemo(() => displayedRows.map((r) => r.account), [displayedRows]);
  const effectiveFooter = useMemo(
    () => computeFilteredFooter(accountRows, view.footer, null, reportingCurrency, today),
    [accountRows, reportingCurrency, today, view.footer],
  );
  const schoolCount =
    educationOverview.profiles.length +
    educationOverview.courses.length +
    educationOverview.funding.length;

  useReportGlobalPersonCounts(tab === "accounts" ? educationRowsBeforePersonFilter.length : undefined,
    tab === "accounts" ? educationAccountCountsByPerson : undefined);

  return (
    <section className="screen-shell screen-shell--fixed" data-testid="education-screen">
      <ScreenHeader
        collapsible
        compactSummary={
          <>
            <span className="tag-badge">{t(tab === "accounts" ? "edu-tab-accounts" : "edu-tab-school")}</span>
            <span className="tag-badge">{activePeople.find((person) => person.id === selectedPersonId)?.preferred_name ?? t("edu-filter-person-all")}</span>
            <HeaderSummaryAmount
              label={t("edu-kpi-balance")}
              getMinor={() => computeEducationStudentKpis(
                kpiCourses, kpiFunding, kpiEducationRows, reportingCurrency, reportingScale, today,
              ).educationBalanceMinor}
              currency={reportingCurrency}
              scale={reportingScale}
              maskAmounts={maskAmounts}
            />
          </>
        }
        title={t("edu-screen-title")}
        subtitle={t("edu-screen-subtitle")}
        actions={
          <div className="row-wrap">
            <TabBar
              ariaLabel={t("edu-screen-title")}
              activeTab={tab}
              tabs={[
                {
                  id: "accounts" as const,
                  label: t("edu-tab-accounts"),
                  count: displayedRows.length,
                  testId: "edu-tab-accounts",
                },
                {
                  id: "school" as const,
                  label: t("edu-tab-school"),
                  count: schoolCount,
                  testId: "edu-tab-school",
                },
              ]}
              onSelect={setTab}
            />
            {onChangeViewMode && (
              <ViewModeToggle
                mode={viewMode}
                onChange={onChangeViewMode}
                testId="education-view-mode"
              />
            )}
          </div>
        }
      />

      <StatusBanner banner={banner} onDismiss={() => setBanner(null)} testId="edu-banner" />

      <CollapsibleHeaderSection>
        <EducationStudentKpiStrip
          courses={kpiCourses}
          funding={kpiFunding}
          educationAccounts={kpiEducationRows}
          reportingCurrency={reportingCurrency}
          reportingScale={reportingScale}
          today={today}
          maskAmounts={maskAmounts}
        />

        <EducationFundingBreakdownBar
          items={kpiFunding}
          reportingCurrency={reportingCurrency}
          reportingScale={reportingScale}
          maskAmounts={maskAmounts}
          lockEpoch={lockEpoch}
          activeKind={fundingKindFilter}
          onSelectKind={setFundingKindFilter}
        />
      </CollapsibleHeaderSection>

      {tab === "school" ? (
        <div className="nw-scroll">
          <CollapsibleHeaderSection>
            <EducationDegreeProgressBar courses={kpiCourses} />
          </CollapsibleHeaderSection>
          {viewMode === "spreadsheet" && (
            <>
              <CollapsibleHeaderSection>
                <EducationCoursesFilterBar
                  courses={kpiCourses}
                  filteredCount={filteredCourses.length}
                  statusFilter={courseStatusFilter}
                  onStatusFilterChange={setCourseStatusFilter}
                  termFilter={courseTermFilter}
                  onTermFilterChange={setCourseTermFilter}
                  searchQuery={courseSearchQuery}
                  onSearchQueryChange={setCourseSearchQuery}
                  hideSearch={true}
                  onClearFilters={clearCourseFilters}
                />
              </CollapsibleHeaderSection>
              <EducationCoursesSpreadsheet
                client={client}
                rows={filteredCourses}
                query={courseSearchQuery}
                onQueryChange={setCourseSearchQuery}
                emptyMessage={
                  hasActiveCourseFilters ? t("edu-courses-filter-empty") : undefined
                }
                today={today}
                lockEpoch={lockEpoch}
                enterAdvancesRow={enterAdvancesRow}
                onDataUpdated={onDataUpdated}
                onLockedError={onLockedError}
                onBanner={setBanner}
                onEditCourse={readOnly ? undefined : (course) => {
                  setEditCourseRequest((prev) => ({
                    course,
                    nonce: (prev?.nonce ?? 0) + 1,
                  }));
                }}
                onDeleteCourse={readOnly ? undefined : async (id) => {
                  if (readOnly || deletingCourseIdsRef.current.has(id)) return;
                  const startEpoch = lockEpochRef.current;
                  const target = educationOverview.courses.find((c) => c.id === id);
                  deletingCourseIdsRef.current.add(id);
                  try {
                    if (
                      !(await confirm({
                        message: target
                          ? t("confirm-delete-named-prompt", { name: target.course_name })
                          : t("confirm-delete-prompt"),
                        confirmBeforeDelete,
                      }))
                    ) {
                      return;
                    }
                    if (!mountedRef.current || lockEpochRef.current !== startEpoch) return;
                    setBanner(null);
                    try {
                      await client.deleteEducationCourse(id);
                      if (!mountedRef.current || lockEpochRef.current !== startEpoch) return;
                      await onDataUpdated();
                      if (!mountedRef.current || lockEpochRef.current !== startEpoch) return;
                      pushToast({ kind: "success", text: t("edu-course-deleted") });
                    } catch (err) {
                      if (mountedRef.current && lockEpochRef.current === startEpoch) {
                        handleError(err);
                      }
                    }
                  } finally {
                    deletingCourseIdsRef.current.delete(id);
                  }
                }}
              />
            </>
          )}
          <EducationCoursesSection
            readOnly={readOnly}
            confirmBeforeDelete={confirmBeforeDelete}
            maskAmounts={maskAmounts}
            client={client}
            overview={educationOverview}
            people={people}
            accounts={allAccounts.length > 0 ? allAccounts : accountRows}
            today={today}
            lockEpoch={lockEpoch}
            reportingCurrency={reportingCurrency}
            reportingScale={reportingScale}
            selectedPersonId={selectedPersonId}
            onSelectPerson={setSelectedPersonId}
            courseStatusFilter={courseStatusFilter}
            onCourseStatusFilterChange={setCourseStatusFilter}
            courseTermFilter={courseTermFilter}
            onCourseTermFilterChange={setCourseTermFilter}
            courseSearchQuery={courseSearchQuery}
            onCourseSearchQueryChange={setCourseSearchQuery}
            fundingKindFilter={fundingKindFilter}
            onFundingKindFilterChange={setFundingKindFilter}
            hideCourseFilterBar={viewMode === "spreadsheet"}
            hideCourseList={viewMode === "spreadsheet"}
            editCourseRequest={editCourseRequest}
            onDataUpdated={onDataUpdated}
            onLockedError={onLockedError}
            onBanner={setBanner}
          />
        </div>
      ) : (
        <>
          <CollapsibleHeaderSection>
            <div className="screen-filter-bar">
              <StatusFilterBar
                value={effectiveStatusFilter}
                onChange={handleStatusFilterChange}
                counts={educationStatusCounts}
                testId="education-status-filter"
              />
              <HideZeroToggleChip
                showZeroBalances={effectiveShowZeroBalances}
                onToggle={handleToggleShowZeroBalances}
                hiddenZeroCount={hiddenZeroCount}
                testId="education-hide-zero-chip"
              />
              {!globalPersonFilter?.hideLocalPersonFilter && activePeople.length > 0 && (
                <PersonFilterBar
                  toggleOffOnReselect={true}
                  people={activePeople}
                  selectedPersonId={selectedPersonId}
                  allLabel={t("edu-filter-person-all")}
                  ariaLabel={t("edu-screen-title")}
                  testId="edu-accounts-person-chips"
                  totalCount={educationRowsBeforePersonFilter.length}
                  countsByPersonId={educationAccountCountsByPerson}
                  onSelectPerson={setSelectedPersonId}
                />
              )}
              <span className="tag-badge" data-testid="edu-row-count">
                {t("register-row-count", { count: displayedRows.length })}
              </span>
              <div className="field-hint">{t("ret-education-bucket-note")}</div>
            </div>
          </CollapsibleHeaderSection>

          {viewMode === "spreadsheet" ? (
            <div className="nw-scroll" data-testid="education-spreadsheet-wrap">
              <RetirementSpreadsheet
                onOpenLogin={handleOpenLogin}
                onUpdateLoginUrl={(row, nextUrl) =>
                  saveInlineAccountLoginUrl({ client, onDataUpdated, onLockedError }, row, nextUrl)
                }
                client={client}
                rows={displayedRows}
                emptyMessage={educationRows.length === 0 ? t("edu-accounts-empty") : undefined}
                today={today}
                reportingCurrency={reportingCurrency}
                reportingScale={reportingScale}
                maskAmounts={maskAmounts}
                lockEpoch={lockEpoch}
                enterAdvancesRow={enterAdvancesRow}
                showZeroBalances={effectiveShowZeroBalances}
                onDataUpdated={onDataUpdated}
                onLockedError={onLockedError}
                onBanner={setBanner}
                onSelectRow={onSelectRow}
              />
            </div>
          ) : (
            <div className="nw-scroll" data-testid="education-accounts-list">
              {displayedRows.length === 0 ? (
                <EmptyState
                  variant={effectiveStatusFilter === "closed" ? "filtered" : "default"}
                  message={
                    effectiveStatusFilter === "closed"
                      ? t("status-filter-empty-closed")
                      : t("edu-accounts-empty")
                  }
                  actionLabel={
                    effectiveStatusFilter === "closed"
                      ? t("sub-filter-show-all")
                      : !readOnly && onAddAccount
                        ? t("nav-add-account")
                        : undefined
                  }
                  onAction={
                    effectiveStatusFilter === "closed"
                      ? () => handleStatusFilterChange("all")
                      : !readOnly
                        ? onAddAccount
                        : undefined
                  }
                />
              ) : (
                displayedRows.map((row) => {
                  const acct = row.account;
                  const isClosed = isClosedOnDate(acct.closed_on, today);
                  const scale = acct.currency_scale ?? defaultCurrencyScale(acct.currency);
                  const accentColor = ownerAccentColor(acct.is_joint, acct.primary_owner_color);
                  const cardStyle = { "--row-owner-accent": accentColor } as CSSProperties;
                  const detailDraft = detailDrafts[acct.id];
                  const benDrafts = beneficiaryDrafts[acct.id] ?? [];
                  const isBusy = busyAccountId === acct.id;

                  return (
                    <article
                      key={acct.id}
                      className={isClosed ? "inv-card inv-card--closed" : "inv-card"}
                      style={cardStyle}
                      data-testid={`edu-acct-row-${acct.id}`}
                      onContextMenu={(e) => {
                        const ctx = {
                          client,
                          today,
                          onDataUpdated,
                          onLockedError,
                          onBanner: setBanner,
                          pushToast,
                          getToastEpoch,
                          t,
                          formatError,
                        };
                        openContextMenu(
                          e,
                          buildAccountContextMenuEntries({
                            account: acct,
                            today,
                            maskAmounts,
                            formatMoney,
                            t,
                            onConfirmUnchanged: () => confirmInlineAccountUnchanged(ctx, acct),
                            onClearBalance: () => saveInlineAccountBalance(ctx, acct, null),
                            onOpenDetails: () => onSelectRow(acct),
                            onOpenLogin: handleOpenLogin,
                            onCloseAccount: () => closeInlineAccount(ctx, acct),
                            onReopenAccount: () => reopenInlineAccount(ctx, acct),
                          }),
                        );
                      }}
                    >
                      <div className="inv-card-header">
                        <div className="review-card-title-row">
                          {!acct.is_joint && acct.primary_owner_color && (
                            <span
                              className="owner-dot"
                              style={{ background: acct.primary_owner_color }}
                              aria-hidden="true"
                            />
                          )}
                          <strong>{acct.name}</strong>
                          <span className="tag-badge">{localizeKind(acct.kind, t)}</span>
                          {isClosed && (
                            <ClosedBadge
                              closedOn={acct.closed_on}
                              testId={`edu-closed-badge-${acct.id}`}
                            />
                          )}
                          {(row.subtype_label || acct.subtype) && (
                            <span className="tag-badge">{row.subtype_label ?? acct.subtype}</span>
                          )}
                          <span className="tag-badge">{localizeBucket(acct.bucket, t)}</span>
                          <StalenessBadge staleness={acct.staleness} />
                        </div>
                        <div className="btn-row">
                          {acct.login_url && (
                            <button
                              type="button"
                              className="btn-sm btn-subtle"
                              onClick={() => void handleOpenLogin(acct.login_url!)}
                            >
                              {t("register-open-login")}
                            </button>
                          )}
                          <button
                            type="button"
                            className="btn-sm btn-subtle"
                            onClick={() => onSelectRow(acct)}
                          >
                            {t("register-inspect-row")}
                          </button>
                        </div>
                      </div>

                      <div className="inv-amounts-row">
                        <div className="metric-item">
                          <span className="metric-label">
                            {t("col-balance")} ({acct.currency})
                          </span>
                          <MaskedMoneyValue
                            valueMinor={acct.balance_minor}
                            currency={acct.currency}
                            scale={scale}
                            maskAmounts={maskAmounts}
                            className="text-strong"
                          />
                        </div>
                        <div className="metric-item">
                          <span className="metric-label">{t("ret-ytd-employee")}</span>
                          <MaskedMoneyValue
                            valueMinor={row.ytd_employee_contributions_minor}
                            currency={reportingCurrency}
                            scale={reportingScale}
                            maskAmounts={maskAmounts}
                            className="text-strong"
                          />
                        </div>
                        <div className="metric-item">
                          <span className="metric-label">{t("col-owners")}</span>
                          <span>{acct.owner_names.join(", ")}</span>
                        </div>
                        <div className="metric-item">
                          <span className="metric-label">{t("ret-custodian")}</span>
                          <span>{row.custodian_name ?? t("ret-custodian-none")}</span>
                        </div>
                        <div className="metric-item">
                          <span className="metric-label">{t("col-last-checked")}</span>
                          <span className="mono-num">{formatDate(acct.last_checked)}</span>
                        </div>
                      </div>

                      <AccountNotesBox
                        collapsible
                        summaryTestId={`edu-notes-snippet-${acct.id}`}
                        client={client}
                        account={acct}
                        lockEpoch={lockEpoch}
                        onDataUpdated={onDataUpdated}
                        onLockedError={onLockedError}
                        onBanner={setBanner}
                      />

                      <SecretFieldControl
                        layout="stacked"
                        borderedTop={true}
                        label={t("ret-account-number")}
                        metaHint={acct.last4 ? `(${t("col-last4")}: ${acct.last4})` : undefined}
                        hasSecret={row.has_account_number}
                        unmaskedValue={
                          !maskAmounts ? (row.account_number ?? acct.account_number ?? null) : null
                        }
                        maskedDisplay={
                          maskAmounts && acct.last4?.trim()
                            ? `••••${acct.last4.trim()}`
                            : undefined
                        }
                        isRevealed={secretActions.isRevealed({
                          entity: "retirement_education_detail",
                          id: acct.id,
                          field: "account_number",
                        })}
                        revealedValue={secretActions.getValue({
                          entity: "retirement_education_detail",
                          id: acct.id,
                          field: "account_number",
                        })}
                        emptyText={t("balance-unknown-dash")}
                        valueTestId={`edu-acct-number-${acct.id}`}
                        revealBusy={secretActions.isRevealBusy({
                          entity: "retirement_education_detail",
                          id: acct.id,
                          field: "account_number",
                        })}
                        copyBusy={secretActions.isCopyBusy({
                          entity: "retirement_education_detail",
                          id: acct.id,
                          field: "account_number",
                        })}
                        copiedSecondsLeft={secretActions.copiedSecondsLeftFor({
                          entity: "retirement_education_detail",
                          id: acct.id,
                          field: "account_number",
                        })}
                        revealedSecondsLeft={secretActions.revealedSecondsLeftFor({
                          entity: "retirement_education_detail",
                          id: acct.id,
                          field: "account_number",
                        })}
                        onToggleReveal={() =>
                          void secretActions.toggleReveal({
                            entity: "retirement_education_detail",
                            id: acct.id,
                            field: "account_number",
                          })
                        }
                        onCopy={() =>
                          void secretActions.copySecret({
                            entity: "retirement_education_detail",
                            id: acct.id,
                            field: "account_number",
                          })
                        }
                      />

                      {detailDraft && (
                        <div className="inv-detail-editor">
                          <label className="field">
                            <span className="field-label">{t("ret-custodian")}</span>
                            <LedgerWriteSelect
                              aria-label={`${acct.name} ${t("ret-custodian")}`}
                              value={detailDraft.custodian_person_id}
                              disabled={isBusy || readOnly}
                              onChange={(e) =>
                                setDetailDrafts((prev) => ({
                                  ...prev,
                                  [acct.id]: {
                                    ...detailDraft,
                                    custodian_person_id: e.target.value,
                                  },
                                }))
                              }
                            >
                              <option value="">{t("ret-custodian-none")}</option>
                              {activePeople.map((p) => (
                                <option key={p.id} value={String(p.id)}>
                                  {p.preferred_name}
                                </option>
                              ))}
                            </LedgerWriteSelect>
                          </label>
                          <div className="field">
                            <label className="field-label" htmlFor={`edu-acct-num-in-${acct.id}`}>
                              {t("ret-account-number-input")}
                            </label>
                            <PasswordInput
                              id={`edu-acct-num-in-${acct.id}`}
                              showCapsLock={false}
                              inputClassName="mono-num"
                              autoComplete="off"
                              ariaLabel={`${acct.name} ${t("ret-account-number-input")}`}
                              value={detailDraft.account_number}
                              disabled={isBusy || readOnly}
                              lockEpoch={lockEpoch}
                              onChange={(next) =>
                                setDetailDrafts((prev) => ({
                                  ...prev,
                                  [acct.id]: {
                                    ...detailDraft,
                                    account_number: next,
                                    clear_account_number: false,
                                  },
                                }))
                              }
                            />
                          </div>
                          <label className="field" style={{ width: "90px" }}>
                            <span className="field-label">{t("col-last4")}</span>
                            <LedgerWriteInput
                              type="text"
                              maxLength={8}
                              aria-label={`${acct.name} ${t("col-last4")}`}
                              value={detailDraft.last4}
                              disabled={isBusy || readOnly}
                              onChange={(e) =>
                                setDetailDrafts((prev) => ({
                                  ...prev,
                                  [acct.id]: { ...detailDraft, last4: e.target.value },
                                }))
                              }
                            />
                          </label>
                          {row.has_account_number && (
                            <label className="checkbox-field checkbox-field--center">
                              <LedgerWriteInput
                                type="checkbox"
                                aria-label={`${acct.name} ${t("ret-account-number-clear")}`}
                                checked={detailDraft.clear_account_number}
                                disabled={isBusy || readOnly}
                                onChange={(e) =>
                                  setDetailDrafts((prev) => ({
                                    ...prev,
                                    [acct.id]: {
                                      ...detailDraft,
                                      clear_account_number: e.target.checked,
                                      account_number: e.target.checked ? "" : detailDraft.account_number,
                                    },
                                  }))
                                }
                              />
                              <span>{t("ret-account-number-clear")}</span>
                            </label>
                          )}
                          <LedgerWriteButton
                            type="button"
                            className="btn-primary btn-sm"
                            disabled={isBusy || readOnly}
                            onClick={() => void handleSaveDetail(row)}
                          >
                            {t("ret-detail-save")}
                          </LedgerWriteButton>
                        </div>
                      )}

                      <BeneficiariesEditor
                        recordLabel={acct.name}
                        savedBeneficiaries={row.beneficiaries}
                        drafts={benDrafts}
                        people={activePeople}
                        busy={isBusy || readOnly}
                        lockEpoch={lockEpoch}
                        onAdd={() =>
                          setBeneficiaryDrafts((prev) => ({
                            ...prev,
                            [acct.id]: [
                              ...(prev[acct.id] ?? []),
                              { person_id: activePeople[0]!.id, percent: "" },
                            ],
                          }))
                        }
                        onChangePerson={(idx, personId) =>
                          setBeneficiaryDrafts((prev) => {
                            const list = [...(prev[acct.id] ?? [])];
                            const existing = list[idx];
                            if (!existing) return prev;
                            list[idx] = { ...existing, person_id: personId };
                            return { ...prev, [acct.id]: list };
                          })
                        }
                        onChangePercent={(idx, percent) =>
                          setBeneficiaryDrafts((prev) => {
                            const list = [...(prev[acct.id] ?? [])];
                            const existing = list[idx];
                            if (!existing) return prev;
                            list[idx] = { ...existing, percent };
                            return { ...prev, [acct.id]: list };
                          })
                        }
                        onRemove={(idx) =>
                          setBeneficiaryDrafts((prev) => ({
                            ...prev,
                            [acct.id]: (prev[acct.id] ?? []).filter((_, i) => i !== idx),
                          }))
                        }
                        onResetDrafts={() =>
                          setBeneficiaryDrafts((prev) => ({
                            ...prev,
                            [acct.id]: row.beneficiaries.map((b) => ({
                              person_id: b.person_id,
                              percent: bpsToEditablePercent(b.percent_bps),
                            })),
                          }))
                        }
                        onSave={() => void handleSaveBeneficiaries(row)}
                      />

                      <SignupBonusPanel
                        maskAmounts={maskAmounts}
                        client={client}
                        account={acct}
                        bonuses={signupBonuses}
                        today={today}
                        lockEpoch={lockEpoch}
                        onDataUpdated={onDataUpdated}
                        onLockedError={onLockedError}
                        onBanner={setBanner}
                      />
                    </article>
                  );
                })
              )}
            </div>
          )}

          <FooterAndSnapshot
            maskAmounts={maskAmounts}
            footer={effectiveFooter}
            snapshot={view.snapshot}
            rows={accountRows}
            reportingCurrency={reportingCurrency}
            reportingScale={reportingScale}
            isFiltered={true}
            today={today}
          />
        </>
      )}
    </section>
  );
});
