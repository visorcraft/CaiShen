import { LedgerWriteButton, LedgerWriteForm, LedgerWriteInput, LedgerWriteSelect, useLedgerReadOnly } from "./LedgerWriteControls";
import { useEffect, useMemo, useRef, useState, type CSSProperties, type FormEvent } from "react";
import { useI18n } from "@/i18n/I18nProvider";
import { defaultCurrencyScale } from "@/i18n/format";
import type { CaiShenClient } from "@/ipc/client";
import { beginEditorSecretLoad } from "./revealEditorSecrets";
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
import { AccountNotesBox } from "./AccountNotesBox";
import { BeneficiariesEditor, type BeneficiaryDraftRow } from "./BeneficiariesEditor";
import { EmptyState } from "./EmptyState";
import { FooterAndSnapshot } from "./FooterAndSnapshot";
import { MaskedMoneyValue } from "./MaskedValue";
import { PasswordInput } from "./PasswordInput";
import { useGlobalPersonFilter, useReportGlobalPersonCounts } from "@/hooks/useGlobalPersonFilter";
import { PersonFilterBar } from "./PersonFilterBar";
import { computeFilteredFooter } from "./RegisterGrid";
import { RetirementKpiStrip, computeRetirementKpiMetrics } from "./RetirementKpiStrip";
import {
  RetirementFilterBar,
  RetirementTaxMixBar,
  computeRetirementFilterCounts,
  filterRetirementAccounts,
  getRetirementTreatmentLabelKey,
  type RetirementTaxTreatmentFilter,
} from "./RetirementTaxMixBar";
import { CollapsibleHeaderSection, HeaderSummaryAmount, ScreenHeader, useScreenChrome, withScreenChrome } from "./ScreenHeader";
import { SecretFieldControl } from "./SecretFieldControl";
import { SignupBonusPanel } from "./SignupBonusPanel";
import { StalenessBadge, localizeBucket, localizeKind } from "./StalenessBadge";
import { StatusBanner, type BannerMessage } from "./StatusBanner";
import { useToast } from "./ToastProvider";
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
  saveInlineAccountLoginUrl,
} from "./spreadsheet/sheetActions";
import { buildAccountContextMenuEntries, useContextMenu } from "./ContextMenu";
import {
  bpsToEditablePercent,
  isZeroMinorBalance,
  ownerAccentColor,
  parsePercentToBps,
} from "./formHelpers";
import { useDialogA11y } from "./useDialogA11y";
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

function retirementDetailDraft(row: RetirementEducationRowDto): DetailDraft {
  return {
    custodian_person_id: row.custodian_person_id == null ? "" : String(row.custodian_person_id),
    accepts_employer_contributions: row.accepts_employer_contributions,
    account_number: row.account_number ?? row.account.account_number ?? "",
    last4: row.account.last4 ?? "",
    clear_account_number: false,
  };
}

export const RetirementEducationScreen = withScreenChrome(function RetirementEducationScreen({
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
  const { onAddAccount } = useScreenChrome();
  const readOnly = useLedgerReadOnly();
  const { openContextMenu } = useContextMenu();
  const { pushToast, getToastEpoch } = useToast();
  const activePeople = useMemo(() => people.filter((p) => !p.archived), [people]);
  const globalPersonFilter = useGlobalPersonFilter();
  const [localPersonId, setLocalPersonId] = useState<number | null>(null);
  const selectedPersonId = globalPersonFilter ? globalPersonFilter.selectedPersonId : localPersonId;
  const setSelectedPersonId = globalPersonFilter?.setSelectedPersonId ?? setLocalPersonId;
  const [treatmentFilter, setTreatmentFilter] = useState<RetirementTaxTreatmentFilter>("all");
  const [localStatusFilter, setLocalStatusFilter] = useState<AccountStatusFilter>("open");
  const effectiveStatusFilter = statusFilter ?? localStatusFilter;
  const handleStatusFilterChange = onStatusFilterChange ?? setLocalStatusFilter;
  const [banner, setBanner] = useState<BannerMessage | null>(null);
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
  const [detailDraft, setDetailDraft] = useState<DetailDraft | null>(null);
  const [beneficiaryDrafts, setBeneficiaryDrafts] = useState<BeneficiaryDraftRow[]>([]);
  const savedDetailRef = useRef<DetailDraft | null>(null);
  const savedBeneficiariesRef = useRef<BeneficiaryDraftRow[]>([]);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [busyAccountId, setBusyAccountId] = useState<number | null>(null);
  const saveBusyRef = useRef(false);
  const editButtonRef = useRef<HTMLButtonElement>(null);
  const custodianRef = useRef<HTMLSelectElement>(null);
  const mountedRef = useRef(true);
  const lockEpochRef = useRef(lockEpoch);
  lockEpochRef.current = lockEpoch;
  const detailSecretLoadGen = useRef(0);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (editingId !== null) custodianRef.current?.focus();
  }, [editingId]);

  const [subtypesOpen, setSubtypesOpen] = useState(false);
  const subtypesDialogRef = useRef<HTMLDivElement>(null);
  const [subtypeKind, setSubtypeKind] = useState<"retirement" | "education">("retirement");
  const [subtypeCode, setSubtypeCode] = useState("");
  const [subtypeLabel, setSubtypeLabel] = useState("");
  const [subtypeBusy, setSubtypeBusy] = useState(false);
  const closeSubtypes = () => {
    setSubtypesOpen(false);
    setSubtypeKind("retirement");
    setSubtypeCode("");
    setSubtypeLabel("");
  };
  useDialogA11y({ open: subtypesOpen, containerRef: subtypesDialogRef, onClose: closeSubtypes });

  const [prevLockEpoch, setPrevLockEpoch] = useState(lockEpoch);
  if (prevLockEpoch !== lockEpoch) {
    setPrevLockEpoch(lockEpoch);
    setLocalPersonId(null);
    setTreatmentFilter("all");
    setEditingId(null);
    setDetailDraft(null);
    setBeneficiaryDrafts([]);
    savedDetailRef.current = null;
    savedBeneficiariesRef.current = [];
    saveBusyRef.current = false;
    setBusyAccountId(null);
    setSubtypeBusy(false);
    setBanner(null);
    closeSubtypes();
  }

  const openEditor = (row: RetirementEducationRowDto, button: HTMLButtonElement) => {
    editButtonRef.current = button;
    const detail = retirementDetailDraft(row);
    const beneficiaries = row.beneficiaries.map((beneficiary) => ({
      person_id: beneficiary.person_id,
      percent: bpsToEditablePercent(beneficiary.percent_bps),
    }));
    savedDetailRef.current = detail;
    savedBeneficiariesRef.current = beneficiaries;
    setDetailDraft(detail);
    setBeneficiaryDrafts(beneficiaries);
    setEditingId(row.account.id);
    const storedNumber = (row.account_number ?? row.account.account_number ?? "").trim();
    beginEditorSecretLoad(
      client,
      !storedNumber && row.has_account_number
        ? [
            {
              entity: "retirement_education_detail",
              id: row.account.id,
              field: "account_number",
            },
          ]
        : [],
      {
        generation: detailSecretLoadGen,
        epoch: lockEpochRef,
        onLocked: onLockedError,
        apply: (values) => {
          const number = values.account_number;
          if (!number) return;
          setDetailDraft((prev) => {
            if (!prev || prev.account_number !== "" || prev.clear_account_number) return prev;
            return { ...prev, account_number: number };
          });
        },
      },
    );
  };

  const closeEditor = () => {
    detailSecretLoadGen.current += 1;
    setEditingId(null);
    setDetailDraft(null);
    setBeneficiaryDrafts([]);
    savedDetailRef.current = null;
    savedBeneficiariesRef.current = [];
    editButtonRef.current?.focus();
  };

  const handleSaveDetail = async (row: RetirementEducationRowDto) => {
    if (!detailDraft || saveBusyRef.current) return;
    const draft = detailDraft;
    const epochAtStart = lockEpochRef.current;
    saveBusyRef.current = true;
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
      if (beneficiaryDrafts === savedBeneficiariesRef.current) {
        closeEditor();
      } else {
        const savedDetail = { ...draft, clear_account_number: false };
        savedDetailRef.current = savedDetail;
        setDetailDraft(savedDetail);
      }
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
      if (mountedRef.current && lockEpochRef.current === epochAtStart) {
        saveBusyRef.current = false;
        setBusyAccountId(null);
      }
    }
  };

  const handleSaveBeneficiaries = async (row: RetirementEducationRowDto) => {
    if (saveBusyRef.current) return;
    const parsed = [];
    for (const item of beneficiaryDrafts) {
      const bps = parsePercentToBps(item.percent);
      if (bps !== null && Number.isNaN(bps)) {
        setBanner({ kind: "error", text: formatError("invalid_constraint") });
        return;
      }
      parsed.push({ person_id: item.person_id, percent_bps: bps });
    }

    const epochAtStart = lockEpochRef.current;
    saveBusyRef.current = true;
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
      if (detailDraft === savedDetailRef.current) {
        closeEditor();
      } else {
        savedBeneficiariesRef.current = beneficiaryDrafts;
      }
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
        saveBusyRef.current = false;
        setBusyAccountId(null);
      }
    }
  };

  const handleAddSubtype = async (e: FormEvent) => {
    e.preventDefault();
    if (subtypeBusy || !subtypeCode.trim() || !subtypeLabel.trim()) {
      return;
    }
    const epochAtStart = lockEpochRef.current;
    setSubtypeBusy(true);
    setBanner(null);
    try {
      const created = await client.addAccountSubtype({
        account_kind: subtypeKind,
        code: subtypeCode.trim(),
        label: subtypeLabel.trim(),
      });
      if (!mountedRef.current || lockEpochRef.current !== epochAtStart) return;
      setSubtypeCode("");
      setSubtypeLabel("");
      setBanner({
        kind: "success",
        text: t("ret-subtype-added", { label: created.label, code: created.code }),
      });
      await onDataUpdated();
    } catch (err) {
      if (mountedRef.current && lockEpochRef.current === epochAtStart) handleError(err);
    } finally {
      if (mountedRef.current && lockEpochRef.current === epochAtStart) setSubtypeBusy(false);
    }
  };

  useEffect(() => {
    if (localPersonId !== null && !activePeople.some((p) => p.id === localPersonId)) {
      setLocalPersonId(null);
    }
  }, [activePeople, localPersonId]);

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

  useReportGlobalPersonCounts(rowsBeforePersonFilter.length, countsByPerson);

  return (
    <section className="screen-shell screen-shell--fixed" data-testid="retirement-screen">
      <ScreenHeader
        collapsible
        compactSummary={
          <>
            <span className="tag-badge">{t("register-row-count", { count: displayedRows.length })}</span>
            {selectedPersonId !== null && <span className="tag-badge">{selectedPersonName}</span>}
            {treatmentFilter !== "all" && <span className="tag-badge">{t(getRetirementTreatmentLabelKey(treatmentFilter))}</span>}
            <HeaderSummaryAmount
              label={t("ret-kpi-total")}
              getMinor={() => computeRetirementKpiMetrics(displayedRows, reportingCurrency, reportingScale).totalRetirementMinor}
              currency={reportingCurrency}
              scale={reportingScale}
              maskAmounts={maskAmounts}
            />
          </>
        }
        title={t("ret-title")}
        subtitle={t("ret-subtitle")}
        actions={
          <div className="row-wrap">
            <CollapsibleHeaderSection>
              <span className="tag-badge" data-testid="ret-row-count">
                {t("register-row-count", { count: displayedRows.length })}
              </span>
            </CollapsibleHeaderSection>
            <LedgerWriteButton
              type="button"
              className="btn-sm"
              aria-haspopup="dialog"
              onClick={() => setSubtypesOpen(true)}
            >
              {t("ret-subtypes-manage")}
            </LedgerWriteButton>
            {onChangeViewMode && (
              <ViewModeToggle
                mode={viewMode}
                onChange={onChangeViewMode}
                testId="retirement-view-mode"
              />
            )}
          </div>
        }
      />

      {!subtypesOpen && <StatusBanner banner={banner} onDismiss={() => setBanner(null)} testId="ret-banner" />}

      <CollapsibleHeaderSection>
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
          {!globalPersonFilter?.hideLocalPersonFilter && activePeople.length > 0 && (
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
      </CollapsibleHeaderSection>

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
            onOpenLogin={handleOpenLogin}
            onUpdateLoginUrl={(row, nextUrl) =>
              saveInlineAccountLoginUrl({ client, onDataUpdated, onLockedError }, row, nextUrl)
            }
            client={client}
            rows={displayedRows}
            emptyMessage={view.rows.length === 0 ? t("ret-empty") : undefined}
            today={today}
            reportingCurrency={reportingCurrency}
            reportingScale={reportingScale}
            maskAmounts={maskAmounts}
            lockEpoch={lockEpoch}
            enterAdvancesRow={enterAdvancesRow}
            showZeroBalances={showZeroBalances}
            onDataUpdated={onDataUpdated}
            onLockedError={onLockedError}
            onBanner={setBanner}
            onSelectRow={onSelectRow}
          />
        </div>
      ) : (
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
              const isBusy = busyAccountId === acct.id;
              const isEditing = editingId === acct.id;

              return (
                <article
                  key={acct.id}
                  className={isClosed ? "inv-card inv-card--closed" : "inv-card"}
                  style={cardStyle}
                  data-testid={`ret-row-${acct.id}`}
                  onKeyDown={(e) => {
                    if (isEditing && !isBusy && e.key === "Escape" && !e.defaultPrevented) {
                      e.preventDefault();
                      e.stopPropagation();
                      closeEditor();
                    }
                  }}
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
                    </div>

                    <div className="btn-row">
                      <LedgerWriteButton
                        type="button"
                        className="btn-sm btn-subtle"
                        aria-expanded={isEditing}
                        disabled={busyAccountId !== null && !isEditing}
                        onClick={(e) => {
                          if (saveBusyRef.current) return;
                          if (isEditing) closeEditor();
                          else openEditor(row, e.currentTarget);
                        }}
                      >
                        {t("ctx-edit")}
                      </LedgerWriteButton>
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
                        className="mono-num text-strong"
                      />
                    </div>

                    <div className="metric-item" data-testid={`ret-ytd-${acct.id}`}>
                      <span className="metric-label">{t("ret-ytd-employee")}</span>
                      <MaskedMoneyValue
                        valueMinor={row.ytd_employee_contributions_minor}
                        currency={reportingCurrency}
                        scale={reportingScale}
                        maskAmounts={maskAmounts}
                        className="mono-num text-strong"
                      />
                    </div>

                    <div className="metric-item" data-testid={`ret-room-${acct.id}`}>
                      <span className="metric-label">{t("ret-shared-room")}</span>
                      {row.shared_owner_room_minor != null ? (
                        <MaskedMoneyValue
                          valueMinor={row.shared_owner_room_minor}
                          currency={reportingCurrency}
                          scale={reportingScale}
                          maskAmounts={maskAmounts}
                          className="mono-num text-strong"
                        />
                      ) : (
                        <span className="mono-num text-strong">{t("ret-room-not-set")}</span>
                      )}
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
                    unmaskedValue={
                      !maskAmounts ? (row.account_number ?? acct.account_number ?? null) : null
                    }
                    maskedDisplay={
                      maskAmounts && acct.last4?.trim() ? `••••${acct.last4.trim()}` : undefined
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
                  {isEditing && detailDraft && (
                    <div className="inv-detail-editor">
                      <label className="field">
                        <span className="field-label">{t("ret-custodian")}</span>
                        <LedgerWriteSelect
                          ref={custodianRef}
                          aria-label={`${acct.name} ${t("ret-custodian")}`}
                          value={detailDraft.custodian_person_id}
                          disabled={isBusy}
                          onChange={(e) =>
                            setDetailDraft({ ...detailDraft, custodian_person_id: e.target.value })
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
                        <label className="field-label" htmlFor={`ret-acct-num-in-${acct.id}`}>
                          {t("ret-account-number-input")}
                        </label>
                        <PasswordInput
                          id={`ret-acct-num-in-${acct.id}`}
                          showCapsLock={false}
                          inputClassName="mono-num"
                          autoComplete="off"
                          ariaLabel={`${acct.name} ${t("ret-account-number-input")}`}
                          value={detailDraft.account_number}
                          disabled={isBusy || readOnly}
                          lockEpoch={lockEpoch}
                          onChange={(next) =>
                            setDetailDraft({
                              ...detailDraft,
                              account_number: next,
                              clear_account_number: false,
                            })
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
                          disabled={isBusy}
                          onChange={(e) =>
                            setDetailDraft({ ...detailDraft, last4: e.target.value })
                          }
                        />
                      </label>

                      <label className="checkbox-field checkbox-field--center">
                        <LedgerWriteInput
                          type="checkbox"
                          checked={detailDraft.accepts_employer_contributions}
                          disabled={isBusy}
                          onChange={(e) =>
                            setDetailDraft({
                              ...detailDraft,
                              accepts_employer_contributions: e.target.checked,
                            })
                          }
                        />
                        <span>{t("ret-employer-contrib")}</span>
                      </label>

                      {row.has_account_number && (
                        <label className="checkbox-field checkbox-field--center">
                          <LedgerWriteInput
                            type="checkbox"
                            checked={detailDraft.clear_account_number}
                            disabled={isBusy}
                            onChange={(e) =>
                              setDetailDraft({
                                ...detailDraft,
                                clear_account_number: e.target.checked,
                                account_number: e.target.checked ? "" : detailDraft.account_number,
                              })
                            }
                          />
                          <span>{t("ret-account-number-clear")}</span>
                        </label>
                      )}

                      <LedgerWriteButton
                        type="button"
                        className="btn-primary btn-sm"
                        disabled={isBusy}
                        aria-busy={isBusy || undefined}
                        onClick={() => void handleSaveDetail(row)}
                      >
                        {t("ret-detail-save")}
                      </LedgerWriteButton>
                      <button type="button" className="btn-sm btn-subtle" disabled={isBusy} onClick={closeEditor}>
                        {t("dialog-cancel")}
                      </button>
                    </div>
                  )}

                  {/* Beneficiaries Section */}
                  <BeneficiariesEditor
                    recordLabel={acct.name}
                    savedBeneficiaries={row.beneficiaries}
                    readOnly={!isEditing}
                    drafts={isEditing ? beneficiaryDrafts : []}
                    people={activePeople}
                    busy={isBusy}
                    lockEpoch={lockEpoch}
                    summaryTestId={`ret-beneficiaries-summary-${acct.id}`}
                    onAdd={() =>
                      setBeneficiaryDrafts((prev) => [
                        ...prev,
                        { person_id: activePeople[0]!.id, percent: "" },
                      ])
                    }
                    onChangePerson={(idx, personId) =>
                      setBeneficiaryDrafts((prev) =>
                        prev.map((draft, i) => i === idx ? { ...draft, person_id: personId } : draft),
                      )
                    }
                    onChangePercent={(idx, percent) =>
                      setBeneficiaryDrafts((prev) =>
                        prev.map((draft, i) => i === idx ? { ...draft, percent } : draft),
                      )
                    }
                    onRemove={(idx) => setBeneficiaryDrafts((prev) => prev.filter((_, i) => i !== idx))}
                    onSave={() => void handleSaveBeneficiaries(row)}
                  />

                  <AccountNotesBox
                    collapsible
                    summaryTestId={`ret-notes-snippet-${acct.id}`}
                    client={client}
                    account={acct}
                    lockEpoch={lockEpoch}
                    onDataUpdated={onDataUpdated}
                    onLockedError={onLockedError}
                    onBanner={setBanner}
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
        </section>
      )}

      {subtypesOpen && (
        <div
          ref={subtypesDialogRef}
          tabIndex={-1}
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="ret-subtypes-title"
          data-testid="subtypes-panel"
          onClick={(e) => {
            if (e.target === e.currentTarget && !subtypeLabel.trim() && !subtypeCode.trim()) closeSubtypes();
          }}
        >
          <div className="modal-panel">
            <div className="modal-header">
              <h2 id="ret-subtypes-title">{t("ret-subtypes-title")}</h2>
              <button type="button" className="btn-sm btn-subtle" onClick={closeSubtypes}>{t("settings-close")}</button>
            </div>
            <StatusBanner banner={banner} onDismiss={() => setBanner(null)} testId="ret-banner" />
            <div className="chip-group" data-testid="subtype-list">
              {subtypes.map((st) => (
                <span key={st.id} className="tag-badge">
                  {st.label} ({st.code})
                </span>
              ))}
            </div>

            <LedgerWriteForm className="form-grid" onSubmit={(e) => void handleAddSubtype(e)}>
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
                    placeholder={t("ret-subtype-code-placeholder")}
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
            </LedgerWriteForm>
          </div>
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
    </section>
  );
});
