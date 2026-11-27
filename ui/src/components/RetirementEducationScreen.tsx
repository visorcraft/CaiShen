import { memo, useEffect, useMemo, useRef, useState, type CSSProperties, type FormEvent } from "react";
import { EMPTY_EDUCATION_OVERVIEW } from "@/hooks/appDefaults";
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
} from "@/ipc/types";
import { BeneficiariesEditor, type BeneficiaryDraftRow } from "./BeneficiariesEditor";
import { EducationCoursesSection } from "./EducationCoursesSection";
import { EmptyState } from "./EmptyState";
import { FooterAndSnapshot } from "./FooterAndSnapshot";
import { computeFilteredFooter } from "./RegisterGrid";
import { ScreenHeader } from "./ScreenHeader";
import { SecretFieldControl } from "./SecretFieldControl";
import { SignupBonusPanel } from "./SignupBonusPanel";
import { StalenessBadge, localizeBucket, localizeKind } from "./StalenessBadge";
import { StatusBanner, type BannerMessage } from "./StatusBanner";
import {
  ClosedBadge,
  StatusFilterBar,
  isClosedOnDate,
  matchesStatusFilter,
  type AccountStatusFilter,
} from "./StatusFilterBar";
import { TabBar } from "./TabBar";
import {
  bpsToEditablePercent,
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
  people: PersonDto[];
  allAccounts?: AccountRowDto[];
  subtypes: AccountSubtypeDto[];
  benefits: BenefitsRecordDto[];
  educationOverview?: EducationOverviewDto;
  signupBonuses?: readonly SignupBonusViewDto[];
  statusFilter?: AccountStatusFilter;
  onStatusFilterChange?: (next: AccountStatusFilter) => void;
  today?: string;
  lockEpoch: number;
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
  people,
  allAccounts = [],
  subtypes,
  benefits,
  educationOverview = EMPTY_EDUCATION_OVERVIEW,
  signupBonuses = [],
  statusFilter,
  onStatusFilterChange,
  today = "",
  lockEpoch,
  reportingCurrency,
  reportingScale,
  onDataUpdated,
  onLockedError,
  onSelectRow,
}: RetirementEducationScreenProps) {
  const { t, formatMoney, formatDate, formatError } = useI18n();
  const activePeople = useMemo(() => people.filter((p) => !p.archived), [people]);
  const [tab, setTab] = useState<"accounts" | "school">("accounts");
  const [localStatusFilter, setLocalStatusFilter] = useState<AccountStatusFilter>("open");
  const effectiveStatusFilter = statusFilter ?? localStatusFilter;
  const handleStatusFilterChange = onStatusFilterChange ?? setLocalStatusFilter;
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
  const prevRowsRef = useRef(view.rows);

  // Subtype form
  const [subtypeKind, setSubtypeKind] = useState<"retirement" | "education">("retirement");
  const [subtypeCode, setSubtypeCode] = useState("");
  const [subtypeLabel, setSubtypeLabel] = useState("");
  const [subtypeBusy, setSubtypeBusy] = useState(false);

  // Benefits form (create or edit)
  const [editingBenefitId, setEditingBenefitId] = useState<number | null>(null);
  const [editingBenefitVersion, setEditingBenefitVersion] = useState<number>(1);
  const [benefitPersonId, setBenefitPersonId] = useState<number>(activePeople[0]?.id ?? 0);
  const [benefitProgram, setBenefitProgram] = useState("");
  const [benefitLoginUrl, setBenefitLoginUrl] = useState("");
  const [benefitLoginUser, setBenefitLoginUser] = useState("");
  const [benefitNotes, setBenefitNotes] = useState("");
  const [benefitBusy, setBenefitBusy] = useState(false);

  useEffect(() => {
    if (activePeople.length > 0 && !activePeople.some((p) => p.id === benefitPersonId)) {
      setBenefitPersonId(activePeople[0]!.id);
    }
  }, [activePeople, benefitPersonId]);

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

    setBusyAccountId(row.account.id);
    setBanner(null);
    try {
      await client.setAccountBeneficiaries({
        account_id: row.account.id,
        beneficiaries: parsed,
      });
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
      handleError(err);
    } finally {
      setBusyAccountId(null);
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

  const resetBenefitForm = () => {
    setEditingBenefitId(null);
    setEditingBenefitVersion(1);
    setBenefitProgram("");
    setBenefitLoginUrl("");
    setBenefitLoginUser("");
    setBenefitNotes("");
  };

  const handleSubmitBenefit = async (e: FormEvent) => {
    e.preventDefault();
    if (!benefitPersonId || !benefitProgram.trim()) {
      return;
    }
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
      resetBenefitForm();
      setBanner({ kind: "success", text: t("ret-benefits-saved", { name: saved.program_name }) });
      await onDataUpdated();
    } catch (err) {
      handleError(err);
    } finally {
      setBenefitBusy(false);
    }
  };

  const handleDeleteBenefit = async (id: number) => {
    setBanner(null);
    try {
      await client.deleteBenefitsRecord(id);
      if (editingBenefitId === id) {
        resetBenefitForm();
      }
      setBanner({ kind: "success", text: t("ret-benefits-deleted") });
      await onDataUpdated();
    } catch (err) {
      handleError(err);
    }
  };

  const displayedRows = useMemo(
    () =>
      view.rows.filter((row) =>
        matchesStatusFilter(isClosedOnDate(row.account.closed_on, today), effectiveStatusFilter),
      ),
    [view.rows, effectiveStatusFilter, today],
  );
  const accountRows = useMemo(() => displayedRows.map((r) => r.account), [displayedRows]);
  const effectiveFooter = useMemo(
    () =>
      effectiveStatusFilter === "closed"
        ? computeFilteredFooter(accountRows, view.footer, null, reportingCurrency, today)
        : view.footer,
    [accountRows, effectiveStatusFilter, reportingCurrency, today, view.footer],
  );
  const schoolCount =
    educationOverview.profiles.length +
    educationOverview.courses.length +
    educationOverview.funding.length;

  return (
    <section className="screen-shell screen-shell--fixed">
      <ScreenHeader
        title={t("ret-title")}
        subtitle={t("ret-subtitle")}
        actions={
          <div className="row-wrap">
            <TabBar
              ariaLabel={t("ret-title")}
              activeTab={tab}
              tabs={[
                {
                  id: "accounts" as const,
                  label: t("ret-tab-accounts-benefits"),
                  count: displayedRows.length,
                  testId: "ret-tab-accounts",
                },
                {
                  id: "school" as const,
                  label: t("ret-tab-school-courses"),
                  count: schoolCount,
                  testId: "ret-tab-school-courses",
                },
              ]}
              onSelect={setTab}
            />
            <span className="tag-badge" data-testid="ret-row-count">
              {t("register-row-count", { count: displayedRows.length })}
            </span>
          </div>
        }
      />

      <StatusBanner banner={banner} onDismiss={() => setBanner(null)} testId="ret-banner" />

      {tab === "school" ? (
        <EducationCoursesSection
          client={client}
          overview={educationOverview}
          people={people}
          accounts={allAccounts.length > 0 ? allAccounts : accountRows}
          today={today}
          lockEpoch={lockEpoch}
          reportingCurrency={reportingCurrency}
          reportingScale={reportingScale}
          onDataUpdated={onDataUpdated}
          onLockedError={onLockedError}
          onBanner={setBanner}
        />
      ) : (
        <>
          <div className="screen-filter-bar">
            <StatusFilterBar
              value={effectiveStatusFilter}
              onChange={handleStatusFilterChange}
              testId="retirement-status-filter"
            />
            <div className="field-hint">
              {t("ret-education-bucket-note")} {t("ret-room-rule-note")}
            </div>
          </div>

          <div className="investments-layout">
        {/* Left: Retirement & Education Accounts */}
        <section
          className="investments-list"
          aria-label={t("ret-title")}
          data-testid="retirement-list"
        >
          {displayedRows.length === 0 ? (
            <EmptyState
              message={
                effectiveStatusFilter === "closed"
                  ? t("status-filter-empty-closed")
                  : t("ret-empty")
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
                      <span className="mono-num text-strong">
                        {formatMoney(acct.balance_minor, acct.currency, scale)}
                      </span>
                    </div>

                    <div className="metric-item" data-testid={`ret-ytd-${acct.id}`}>
                      <span className="metric-label">{t("ret-ytd-employee")}</span>
                      <span className="mono-num text-strong">
                        {formatMoney(
                          row.ytd_employee_contributions_minor,
                          reportingCurrency,
                          reportingScale,
                        )}
                      </span>
                    </div>

                    <div className="metric-item" data-testid={`ret-room-${acct.id}`}>
                      <span className="metric-label">{t("ret-shared-room")}</span>
                      <span className="mono-num text-strong">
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

                  <SignupBonusPanel
                    client={client}
                    account={acct}
                    bonuses={signupBonuses}
                    today={today}
                    onDataUpdated={onDataUpdated}
                    onLockedError={onLockedError}
                    onBanner={setBanner}
                  />
                </article>
              );
            })
          )}
        </section>

        {/* Right: Benefits Records (NO balance, NO bucket) + Custom Subtypes */}
        <aside className="quotes-panel">
          {/* Benefits Records Sub-Register */}
          <section
            className="secret-box"
            aria-label={t("ret-benefits-title")}
            data-testid="benefits-panel"
          >
            <div>
              <strong>{t("ret-benefits-title")}</strong>
              <div className="field-hint">{t("ret-benefits-subtitle")}</div>
            </div>

            {activePeople.length > 0 && (
              <form className="form-grid" onSubmit={(e) => void handleSubmitBenefit(e)}>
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
                    rows={2}
                    aria-label={t("ret-benefits-notes")}
                    value={benefitNotes}
                    onChange={(e) => setBenefitNotes(e.target.value)}
                  />
                </label>

                <div className="btn-row">
                  <button
                    type="submit"
                    className="btn-primary btn-sm"
                    disabled={benefitBusy || !benefitProgram.trim()}
                  >
                    {editingBenefitId !== null ? t("ret-benefits-save") : t("ret-benefits-add")}
                  </button>
                  {editingBenefitId !== null && (
                    <button
                      type="button"
                      className="btn-sm btn-subtle"
                      onClick={resetBenefitForm}
                    >
                      {t("dialog-cancel")}
                    </button>
                  )}
                </div>
              </form>
            )}

            {benefits.length === 0 ? (
              <div className="field-hint">{t("ret-benefits-empty")}</div>
            ) : (
              <div className="quotes-list" data-testid="benefits-list">
                {benefits.map((b) => (
                  <div key={b.id} className="quote-row" data-testid={`benefit-row-${b.id}`}>
                    <div style={{ display: "flex", flexDirection: "column", gap: "2px" }}>
                      <strong>{b.program_name}</strong>
                      <div className="field-hint">
                        {b.person_name}
                        {b.login_username ? ` · ${b.login_username}` : ""}
                      </div>
                      {b.notes && <div className="field-hint">{b.notes}</div>}
                    </div>
                    <div style={{ display: "flex", gap: "4px", flexWrap: "wrap" }}>
                      {b.login_url && (
                        <button
                          type="button"
                          className="btn-sm btn-subtle"
                          onClick={() => void handleOpenLogin(b.login_url!)}
                        >
                          {t("register-open-login")}
                        </button>
                      )}
                      <button
                        type="button"
                        className="btn-sm"
                        onClick={() => {
                          setEditingBenefitId(b.id);
                          setEditingBenefitVersion(b.version);
                          setBenefitPersonId(b.person_id);
                          setBenefitProgram(b.program_name);
                          setBenefitLoginUrl(b.login_url ?? "");
                          setBenefitLoginUser(b.login_username ?? "");
                          setBenefitNotes(b.notes ?? "");
                        }}
                      >
                        {t("ret-benefits-edit")}
                      </button>
                      <button
                        type="button"
                        className="btn-sm btn-danger"
                        onClick={() => void handleDeleteBenefit(b.id)}
                      >
                        {t("ret-benefits-delete")}
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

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

      <FooterAndSnapshot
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
