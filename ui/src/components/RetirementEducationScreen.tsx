import { memo, useEffect, useMemo, useRef, useState, type CSSProperties, type FormEvent } from "react";
import { useI18n } from "@/i18n/I18nProvider";
import { defaultCurrencyScale } from "@/i18n/format";
import type { CaiShenClient } from "@/ipc/client";
import type {
  AccountRowDto,
  AccountSubtypeDto,
  BenefitsRecordDto,
  EducationOverviewDto,
  PersonDto,
  RetirementEducationRowDto,
  RetirementEducationViewDto,
  SignupBonusViewDto,
  ViewMode,
} from "@/ipc/types";
import { AccountNotesBox, formatNotesSnippet } from "./AccountNotesBox";
import { BeneficiariesEditor, type BeneficiaryDraftRow } from "./BeneficiariesEditor";
import { EmptyState } from "./EmptyState";
import { FooterAndSnapshot } from "./FooterAndSnapshot";
import { PersonFilterBar } from "./PersonFilterBar";
import { computeFilteredFooter } from "./RegisterGrid";
import { RetirementKpiStrip } from "./RetirementKpiStrip";
import {
  RetirementFilterBar,
  RetirementTaxMixBar,
  computeRetirementFilterCounts,
  filterRetirementAccounts,
  getRetirementTreatmentLabelKey,
  type RetirementTaxTreatmentFilter,
} from "./RetirementTaxMixBar";
import { ScreenHeader } from "./ScreenHeader";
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
import { HideZeroToggleChip } from "./HideZeroToggleChip";
import { RetirementSpreadsheet, ViewModeToggle } from "./spreadsheet";
import {
  closeInlineAccount,
  confirmInlineAccountUnchanged,
  reopenInlineAccount,
  saveInlineAccountBalance,
} from "./spreadsheet/sheetActions";
import { buildAccountContextMenuEntries, useContextMenu } from "./ContextMenu";
import {
  bpsToEditablePercent,
  isZeroMinorBalance,
  ownerAccentColor,
  parsePercentToBps,
} from "./formHelpers";
import { useScreenActions } from "./useScreenActions";
import { useSecretActions } from "./useSecretActions";

interface DetailDraft {
  custodian_person_id: string;
  accepts_employer_contributions: boolean;
  account_number: string;
  last4: string;
  clear_account_number: boolean;
}

export interface RetirementEducationScreenProps {
  client: CaiShenClient;
  view: RetirementEducationViewDto;
  people?: PersonDto[];
  allAccounts?: AccountRowDto[];
  subtypes: AccountSubtypeDto[];
  benefits?: BenefitsRecordDto[];
  educationOverview?: EducationOverviewDto;
  signupBonuses?: readonly SignupBonusViewDto[];
  statusFilter?: AccountStatusFilter;
  onStatusFilterChange?: (next: AccountStatusFilter) => void;
  viewMode?: ViewMode;
  onChangeViewMode?: (next: ViewMode) => void;
  maskAmounts?: boolean;
  enterAdvancesRow?: boolean;
  showZeroBalances?: boolean;
  onToggleShowZeroBalances?: (nextShowZero: boolean) => void;
  today?: string;
  lockEpoch?: number;
  reportingCurrency: string;
  reportingScale: number;
  onDataUpdated: () => Promise<void>;
  onLockedError: () => void;
  onSelectRow: (row: AccountRowDto) => void;
}

function buildRetirementDetailDrafts(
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
            account_number: "",
            last4: row.account.last4 ?? "",
            clear_account_number: false,
          };
  }
  return next;
}

function buildRetirementBeneficiaryDrafts(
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

export const RetirementEducationScreen = memo(function RetirementEducationScreen({
  client,
  view,
  people = [],
  subtypes,
  signupBonuses = [],
  statusFilter,
  onStatusFilterChange,
  viewMode = "boxes",
  onChangeViewMode,
  maskAmounts = false,
  enterAdvancesRow = true,
  showZeroBalances = true,
  onToggleShowZeroBalances,
  today = "",
  lockEpoch = 0,
  reportingCurrency,
  reportingScale,
  onDataUpdated,
  onLockedError,
  onSelectRow,
}: RetirementEducationScreenProps) {
  const { t, formatMoney, formatDate, formatError } = useI18n();
  const { openContextMenu } = useContextMenu();
  const activePeople = useMemo(() => people.filter((p) => !p.archived), [people]);
  const [selectedPersonId, setSelectedPersonId] = useState<number | null>(null);
  const [treatmentFilter, setTreatmentFilter] = useState<RetirementTaxTreatmentFilter>("all");
  const [prevLockEpoch, setPrevLockEpoch] = useState(lockEpoch);
  if (prevLockEpoch !== lockEpoch) {
    setPrevLockEpoch(lockEpoch);
    if (selectedPersonId !== null) {
      setSelectedPersonId(null);
    }
    if (treatmentFilter !== "all") {
      setTreatmentFilter("all");
    }
  }
  const [localStatusFilter, setLocalStatusFilter] = useState<AccountStatusFilter>("open");
  const effectiveStatusFilter = statusFilter ?? localStatusFilter;
  const handleStatusFilterChange = onStatusFilterChange ?? setLocalStatusFilter;
  const amountClass = maskAmounts ? "mono-num text-strong amount-masked" : "mono-num text-strong";
  const [banner, setBanner] = useState<BannerMessage | null>(null);
  const { handleError, openExternalUrl: handleOpenLogin } = useScreenActions({
    client,
    onLockedError,
    onBanner: setBanner,
  });
  const secretActions = useSecretActions({
    client,
    lockEpoch,
    onLockedError,
    onNotice: setBanner,
  });
  const [detailDrafts, setDetailDrafts] = useState<Record<number, DetailDraft>>(() =>
    buildRetirementDetailDrafts(view.rows),
  );
  const [beneficiaryDrafts, setBeneficiaryDrafts] = useState<Record<number, BeneficiaryDraftRow[]>>(
    () => buildRetirementBeneficiaryDrafts(view.rows),
  );
  const [busyAccountId, setBusyAccountId] = useState<number | null>(null);
  const busyBeneficiaryIdsRef = useRef<Set<number>>(new Set());
  const mountedRef = useRef(true);
  const lockEpochRef = useRef(lockEpoch);
  lockEpochRef.current = lockEpoch;
  const prevRowsRef = useRef(view.rows);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // Subtype form
  const [subtypeKind, setSubtypeKind] = useState<"retirement" | "education">("retirement");
  const [subtypeCode, setSubtypeCode] = useState("");
  const [subtypeLabel, setSubtypeLabel] = useState("");
  const [subtypeBusy, setSubtypeBusy] = useState(false);

  useEffect(() => {
    if (prevRowsRef.current === view.rows) {
      return;
    }
    prevRowsRef.current = view.rows;
    setDetailDrafts((prev) => buildRetirementDetailDrafts(view.rows, prev));
    setBeneficiaryDrafts((prev) => buildRetirementBeneficiaryDrafts(view.rows, prev));
  }, [view.rows]);

  const handleSaveDetail = async (row: RetirementEducationRowDto) => {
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
      setBanner({ kind: "success", text: t("ret-detail-saved", { name: row.account.name }) });
      await onDataUpdated();
    } catch (err) {
      handleError(err);
    } finally {
      setBusyAccountId(null);
    }
  };

  const handleSaveBeneficiaries = async (row: RetirementEducationRowDto) => {
    if (busyBeneficiaryIdsRef.current.has(row.account.id) || busyAccountId === row.account.id) {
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

  const handleAddSubtype = async (e: FormEvent) => {
    e.preventDefault();
    if (!subtypeCode.trim() || !subtypeLabel.trim()) {
      return;
    }
    setSubtypeBusy(true);
    setBanner(null);
    try {
      const created = await client.addAccountSubtype({
        account_kind: subtypeKind,
        code: subtypeCode.trim(),
        label: subtypeLabel.trim(),
      });
      setSubtypeCode("");
      setSubtypeLabel("");
      setBanner({
        kind: "success",
        text: t("ret-subtype-added", { label: created.label, code: created.code }),
      });
      await onDataUpdated();
    } catch (err) {
      handleError(err);
    } finally {
      setSubtypeBusy(false);
    }
  };

  useEffect(() => {
    busyBeneficiaryIdsRef.current.clear();
    setBusyAccountId(null);
    setSelectedPersonId(null);
    setBeneficiaryDrafts(buildRetirementBeneficiaryDrafts(view.rows));
  }, [lockEpoch]);

  useEffect(() => {
    if (selectedPersonId !== null && !activePeople.some((p) => p.id === selectedPersonId)) {
      setSelectedPersonId(null);
    }
  }, [activePeople, selectedPersonId]);

  const selectedPersonName = useMemo(() => {
    if (selectedPersonId === null) {
      return "";
    }
    return activePeople.find((p) => p.id === selectedPersonId)?.preferred_name ?? "";
  }, [activePeople, selectedPersonId]);

  const statusCounts = useMemo(
    () =>
      computeStatusCounts(
        view.rows.filter(
          (row) =>
            row.account.kind === "retirement" &&
            (showZeroBalances || !isZeroMinorBalance(row.account.balance_minor)),
        ),
        (row) => isClosedOnDate(row.account.closed_on, today),
        effectiveStatusFilter,
        filterNeedsClosedRows(effectiveStatusFilter),
      ),
    [view.rows, effectiveStatusFilter, showZeroBalances, today],
  );

  const rowsBeforePersonFilter = useMemo(
    () =>
      view.rows.filter(
        (row) =>
          row.account.kind === "retirement" &&
          matchesStatusFilter(isClosedOnDate(row.account.closed_on, today), effectiveStatusFilter) &&
          (showZeroBalances || !isZeroMinorBalance(row.account.balance_minor)),
      ),
    [view.rows, effectiveStatusFilter, showZeroBalances, today],
  );
  const countsByPerson = useMemo(() => {
    const counts = new Map<number, number>();
    for (const row of rowsBeforePersonFilter) {
      for (const ownerId of new Set(row.account.owner_ids)) {
        counts.set(ownerId, (counts.get(ownerId) ?? 0) + 1);
      }
    }
    return counts;
  }, [rowsBeforePersonFilter]);
  const rowsBeforeTreatmentFilter = useMemo(
    () =>
      selectedPersonId === null
        ? rowsBeforePersonFilter
        : rowsBeforePersonFilter.filter((row) => row.account.owner_ids.includes(selectedPersonId)),
    [rowsBeforePersonFilter, selectedPersonId],
  );
  const treatmentCounts = useMemo(
    () => computeRetirementFilterCounts(rowsBeforeTreatmentFilter),
    [rowsBeforeTreatmentFilter],
  );
  const displayedRows = useMemo(
    () => filterRetirementAccounts(rowsBeforeTreatmentFilter, treatmentFilter),
    [rowsBeforeTreatmentFilter, treatmentFilter],
  );
  const hiddenZeroCount = useMemo(() => {
    if (showZeroBalances) {
      return 0;
    }
    let count = 0;
    for (const row of view.rows) {
      if (
        row.account.kind === "retirement" &&
        matchesStatusFilter(isClosedOnDate(row.account.closed_on, today), effectiveStatusFilter) &&
        (selectedPersonId === null || row.account.owner_ids.includes(selectedPersonId)) &&
        isZeroMinorBalance(row.account.balance_minor)
      ) {
        count += 1;
      }
    }
    return count;
  }, [effectiveStatusFilter, selectedPersonId, showZeroBalances, today, view.rows]);
  const accountRows = useMemo(() => displayedRows.map((r) => r.account), [displayedRows]);
  const effectiveFooter = useMemo(
    () => computeFilteredFooter(accountRows, view.footer, selectedPersonId, reportingCurrency, today),
    [accountRows, reportingCurrency, selectedPersonId, today, view.footer],
  );

  return (
    <section className="screen-shell screen-shell--fixed" data-testid="retirement-screen">
      <ScreenHeader
        title={t("ret-title")}
        subtitle={t("ret-subtitle")}
        actions={
          <div className="row-wrap">
            {onChangeViewMode && (
              <ViewModeToggle
                mode={viewMode}
                onChange={onChangeViewMode}
                testId="retirement-view-mode"
              />
            )}
            <span className="tag-badge" data-testid="ret-row-count">
              {t("register-row-count", { count: displayedRows.length })}
            </span>
          </div>
        }
      />

      <StatusBanner banner={banner} onDismiss={() => setBanner(null)} testId="ret-banner" />

      <div className="screen-filter-bar">
        <StatusFilterBar
          value={effectiveStatusFilter}
          onChange={handleStatusFilterChange}
          counts={statusCounts}
          testId="retirement-status-filter"
        />
        <RetirementFilterBar
          value={treatmentFilter}
          onChange={setTreatmentFilter}
          counts={treatmentCounts}
          testId="retirement-treatment-filter"
        />
        {activePeople.length > 0 && (
          <PersonFilterBar
            people={activePeople}
            selectedPersonId={selectedPersonId}
            allLabel={t("register-person-all")}
            ariaLabel={t("nav-people")}
            toggleOffOnReselect={true}
            chipDataAttr="person"
            testId="retirement-person-filter"
            totalCount={rowsBeforePersonFilter.length}
            countsByPersonId={countsByPerson}
            onSelectPerson={setSelectedPersonId}
          />
        )}
        {onToggleShowZeroBalances && (
          <HideZeroToggleChip
            showZeroBalances={showZeroBalances}
            onToggle={onToggleShowZeroBalances}
            hiddenZeroCount={hiddenZeroCount}
            testId="retirement-hide-zero-chip"
          />
        )}
        <div className="field-hint">{t("ret-room-rule-note")}</div>
      </div>

      <RetirementKpiStrip
        rows={displayedRows}
        reportingCurrency={reportingCurrency}
        reportingScale={reportingScale}
        maskAmounts={maskAmounts}
      />

      <RetirementTaxMixBar
        rows={rowsBeforeTreatmentFilter}
        reportingCurrency={reportingCurrency}
        reportingScale={reportingScale}
        today={today}
        maskAmounts={maskAmounts}
        lockEpoch={lockEpoch}
        activeTreatment={treatmentFilter}
        onSelectTreatment={setTreatmentFilter}
      />

      {treatmentFilter !== "all" && displayedRows.length === 0 ? (
        <EmptyState
          variant="filtered"
          testId="ret-treatment-empty"
          message={
            selectedPersonId !== null
              ? t("ret-filter-empty-with-person", {
                  treatment: t(getRetirementTreatmentLabelKey(treatmentFilter)),
                  person: selectedPersonName,
                })
              : t("ret-filter-empty")
          }
          actionLabel={t("ret-filter-clear")}
          onAction={() => {
            setTreatmentFilter("all");
            setSelectedPersonId(null);
          }}
          actionTestId="ret-clear-filters"
        />
      ) : selectedPersonId !== null &&
      displayedRows.length === 0 &&
      rowsBeforePersonFilter.length > 0 ? (
        <EmptyState
          variant="filtered"
          testId="ret-person-empty"
          message={t("ret-no-person-matches", { person: selectedPersonName })}
          actionLabel={t("ret-show-everyone")}
          onAction={() => setSelectedPersonId(null)}
          actionTestId="ret-clear-person-filter"
        />
      ) : viewMode === "spreadsheet" ? (
        <div className="nw-scroll" data-testid="retirement-spreadsheet-wrap">
          <RetirementSpreadsheet
            client={client}
            rows={displayedRows}
            today={today}
            reportingCurrency={reportingCurrency}
            reportingScale={reportingScale}
            maskAmounts={maskAmounts}
            enterAdvancesRow={enterAdvancesRow}
            showZeroBalances={showZeroBalances}
            onDataUpdated={onDataUpdated}
            onLockedError={onLockedError}
            onBanner={setBanner}
            onSelectRow={onSelectRow}
          />
        </div>
      ) : (
        <div className="investments-layout">
        {/* Left: Retirement Accounts */}
        <section
          className="investments-list"
          aria-label={t("ret-title")}
          data-testid="retirement-list"
        >
          {displayedRows.length === 0 ? (
            <EmptyState
              variant={effectiveStatusFilter === "closed" ? "filtered" : "default"}
              message={
                effectiveStatusFilter === "closed"
                  ? t("status-filter-empty-closed")
                  : t("ret-empty")
              }
              actionLabel={
                effectiveStatusFilter === "closed" ? t("sub-filter-show-all") : undefined
              }
              onAction={
                effectiveStatusFilter === "closed"
                  ? () => handleStatusFilterChange("all")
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
                  data-testid={`ret-row-${acct.id}`}
                  onContextMenu={(e) => {
                    const ctx = {
                      client,
                      today,
                      onDataUpdated,
                      onLockedError,
                      onBanner: setBanner,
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
                          testId={`ret-closed-badge-${acct.id}`}
                        />
                      )}
                      {(row.subtype_label || acct.subtype) && (
                        <span className="tag-badge" data-testid={`ret-subtype-${acct.id}`}>
                          {row.subtype_label ?? acct.subtype}
                        </span>
                      )}
                      <span className="tag-badge" data-testid={`ret-bucket-${acct.id}`}>
                        {localizeBucket(acct.bucket, t)}
                      </span>
                      <StalenessBadge staleness={acct.staleness} />
                      {acct.is_joint && (
                        <span className="tag-badge tag-badge--joint">{t("badge-joint")}</span>
                      )}
                      <span className="tag-badge">
                        {row.accepts_employer_contributions
                          ? t("ret-employer-yes")
                          : t("ret-employer-no")}
                      </span>
                      {(() => {
                        const snippet = formatNotesSnippet(acct.notes);
                        return snippet ? (
                          <span
                            className="account-notes-snippet"
                            title={acct.notes ?? undefined}
                            data-testid={`ret-notes-snippet-${acct.id}`}
                          >
                            {t("acct-notes-indicator", { snippet })}
                          </span>
                        ) : null;
                      })()}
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
                      <span className={amountClass}>
                        {formatMoney(acct.balance_minor, acct.currency, scale)}
                      </span>
                    </div>

                    <div className="metric-item" data-testid={`ret-ytd-${acct.id}`}>
                      <span className="metric-label">{t("ret-ytd-employee")}</span>
                      <span className={amountClass}>
                        {formatMoney(
                          row.ytd_employee_contributions_minor,
                          reportingCurrency,
                          reportingScale,
                        )}
                      </span>
                    </div>

                    <div className="metric-item" data-testid={`ret-room-${acct.id}`}>
                      <span className="metric-label">{t("ret-shared-room")}</span>
                      <span className={amountClass}>
                        {row.shared_owner_room_minor != null
                          ? formatMoney(
                              row.shared_owner_room_minor,
                              reportingCurrency,
                              reportingScale,
                            )
                          : t("ret-room-not-set")}
                      </span>
                    </div>

                    <div className="metric-item">
                      <span className="metric-label">{t("col-owners")}</span>
                      <span>{acct.owner_names.join(", ")}</span>
                    </div>

                    <div className="metric-item" data-testid={`ret-custodian-${acct.id}`}>
                      <span className="metric-label">{t("ret-custodian")}</span>
                      <span>{row.custodian_name ?? t("ret-custodian-none")}</span>
                    </div>

                    <div className="metric-item">
                      <span className="metric-label">{t("col-last-checked")}</span>
                      <span className="mono-num">{formatDate(acct.last_checked)}</span>
                    </div>
                  </div>

                  {/* Secret Account Number reveal / copy */}
                  <SecretFieldControl
                    layout="stacked"
                    borderedTop={true}
                    label={t("ret-account-number")}
                    metaHint={acct.last4 ? `(${t("col-last4")}: ${acct.last4})` : undefined}
                    hasSecret={row.has_account_number}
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
                    valueTestId={`ret-acct-number-${acct.id}`}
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

                  {/* Detail Editor */}
                  {detailDraft && (
                    <div className="inv-detail-editor">
                      <label className="field">
                        <span className="field-label">{t("ret-custodian")}</span>
                        <select
                          aria-label={`${acct.name} ${t("ret-custodian")}`}
                          value={detailDraft.custodian_person_id}
                          disabled={isBusy}
                          onChange={(e) =>
                            setDetailDrafts((prev) => ({
                              ...prev,
                              [acct.id]: { ...detailDraft, custodian_person_id: e.target.value },
                            }))
                          }
                        >
                          <option value="">{t("ret-custodian-none")}</option>
                          {activePeople.map((p) => (
                            <option key={p.id} value={String(p.id)}>
                              {p.preferred_name}
                            </option>
                          ))}
                        </select>
                      </label>

                      <label className="field">
                        <span className="field-label">{t("ret-account-number-input")}</span>
                        <input
                          type="password"
                          aria-label={`${acct.name} ${t("ret-account-number-input")}`}
                          value={detailDraft.account_number}
                          disabled={isBusy}
                          onChange={(e) =>
                            setDetailDrafts((prev) => ({
                              ...prev,
                              [acct.id]: {
                                ...detailDraft,
                                account_number: e.target.value,
                                clear_account_number: false,
                              },
                            }))
                          }
                        />
                      </label>

                      <label className="field" style={{ width: "90px" }}>
                        <span className="field-label">{t("col-last4")}</span>
                        <input
                          type="text"
                          maxLength={8}
                          aria-label={`${acct.name} ${t("col-last4")}`}
                          value={detailDraft.last4}
                          disabled={isBusy}
                          onChange={(e) =>
                            setDetailDrafts((prev) => ({
                              ...prev,
                              [acct.id]: { ...detailDraft, last4: e.target.value },
                            }))
                          }
                        />
                      </label>

                      <label className="checkbox-field checkbox-field--center">
                        <input
                          type="checkbox"
                          checked={detailDraft.accepts_employer_contributions}
                          disabled={isBusy}
                          onChange={(e) =>
                            setDetailDrafts((prev) => ({
                              ...prev,
                              [acct.id]: {
                                ...detailDraft,
                                accepts_employer_contributions: e.target.checked,
                              },
                            }))
                          }
                        />
                        <span>{t("ret-employer-contrib")}</span>
                      </label>

                      {row.has_account_number && (
                        <label className="checkbox-field checkbox-field--center">
                          <input
                            type="checkbox"
                            checked={detailDraft.clear_account_number}
                            disabled={isBusy}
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

                      <button
                        type="button"
                        className="btn-primary btn-sm"
                        disabled={isBusy}
                        aria-busy={isBusy || undefined}
                        onClick={() => void handleSaveDetail(row)}
                      >
                        {t("ret-detail-save")}
                      </button>
                    </div>
                  )}

                  {/* Beneficiaries Section */}
                  <BeneficiariesEditor
                    recordLabel={acct.name}
                    savedBeneficiaries={row.beneficiaries}
                    drafts={benDrafts}
                    people={activePeople}
                    busy={isBusy}
                    lockEpoch={lockEpoch}
                    summaryTestId={`ret-beneficiaries-summary-${acct.id}`}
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
                    onSave={() => void handleSaveBeneficiaries(row)}
                  />

                  <AccountNotesBox
                    client={client}
                    account={acct}
                    lockEpoch={lockEpoch}
                    onDataUpdated={onDataUpdated}
                    onLockedError={onLockedError}
                    onBanner={setBanner}
                  />

                  <SignupBonusPanel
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
        </section>

        {/* Right: Custom Subtypes Panel */}
        <aside className="quotes-panel">
          {/* Custom Subtypes Panel */}
          <section className="secret-box" data-testid="subtypes-panel">
            <strong>{t("ret-subtypes-title")}</strong>
            <div className="chip-group" data-testid="subtype-list">
              {subtypes.map((st) => (
                <span key={st.id} className="tag-badge">
                  {st.label} ({st.code})
                </span>
              ))}
            </div>

            <form className="form-grid" onSubmit={(e) => void handleAddSubtype(e)}>
              <label className="field">
                <span className="field-label">{t("ret-subtype-kind")}</span>
                <select
                  aria-label={t("ret-subtype-kind")}
                  value={subtypeKind}
                  onChange={(e) => setSubtypeKind(e.target.value as "retirement" | "education")}
                >
                  <option value="retirement">{t("kind-retirement")}</option>
                  <option value="education">{t("kind-education")}</option>
                </select>
              </label>
              <div className="form-grid-2">
                <label className="field">
                  <span className="field-label">{t("ret-subtype-code")}</span>
                  <input
                    type="text"
                    aria-label={t("ret-subtype-code")}
                    placeholder="sep_ira"
                    value={subtypeCode}
                    onChange={(e) => setSubtypeCode(e.target.value)}
                  />
                </label>
                <label className="field">
                  <span className="field-label">{t("ret-subtype-label")}</span>
                  <input
                    type="text"
                    aria-label={t("ret-subtype-label")}
                    value={subtypeLabel}
                    onChange={(e) => setSubtypeLabel(e.target.value)}
                  />
                </label>
              </div>
              <button
                type="submit"
                className="btn-primary btn-sm"
                disabled={subtypeBusy || !subtypeCode.trim() || !subtypeLabel.trim()}
              >
                {t("ret-subtype-add")}
              </button>
            </form>
          </section>
        </aside>
      </div>
      )}

      <FooterAndSnapshot
        footer={effectiveFooter}
        snapshot={view.snapshot}
        rows={accountRows}
        reportingCurrency={reportingCurrency}
        reportingScale={reportingScale}
        isFiltered={true}
        today={today}
      />
    </section>
  );
});
