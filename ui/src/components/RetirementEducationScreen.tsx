import { useEffect, useMemo, useRef, useState, type CSSProperties, type FormEvent } from "react";
import { useI18n } from "@/i18n/I18nProvider";
import { defaultCurrencyScale } from "@/i18n/format";
import { normalizeIpcError, type CaiShenClient } from "@/ipc/client";
import type {
  AccountRowDto,
  AccountSubtypeDto,
  BenefitsRecordDto,
  PersonDto,
  RetirementEducationRowDto,
  RetirementEducationViewDto,
} from "@/ipc/types";
import { FooterAndSnapshot } from "./FooterAndSnapshot";
import { StalenessBadge, localizeBucket, localizeKind } from "./StalenessBadge";

function formatBpsPercent(bps: number | null | undefined): string {
  if (bps === null || bps === undefined) {
    return "";
  }
  const whole = Math.trunc(bps / 100);
  const rem = Math.abs(bps % 100);
  if (rem === 0) {
    return `${whole}%`;
  }
  const frac = String(rem).padStart(2, "0").replace(/0+$/, "");
  return `${whole}.${frac}%`;
}

function bpsToEditablePercent(bps: number | null | undefined): string {
  if (bps === null || bps === undefined) {
    return "";
  }
  const whole = Math.trunc(bps / 100);
  const rem = Math.abs(bps % 100);
  if (rem === 0) {
    return String(whole);
  }
  return `${whole}.${String(rem).padStart(2, "0").replace(/0+$/, "")}`;
}

function parsePercentToBps(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) {
    return null;
  }
  const match = /^(\d{1,3})(?:\.(\d{1,2}))?$/.exec(trimmed);
  if (!match) {
    return NaN;
  }
  const whole = Number(match[1]);
  const frac = Number((match[2] ?? "").padEnd(2, "0"));
  const bps = whole * 100 + frac;
  if (bps < 0 || bps > 10000) {
    return NaN;
  }
  return bps;
}

interface DetailDraft {
  custodian_person_id: string;
  accepts_employer_contributions: boolean;
  account_number: string;
  last4: string;
  clear_account_number: boolean;
}

interface BeneficiaryDraftRow {
  person_id: number;
  percent: string;
}

export interface RetirementEducationScreenProps {
  client: CaiShenClient;
  view: RetirementEducationViewDto;
  people: PersonDto[];
  subtypes: AccountSubtypeDto[];
  benefits: BenefitsRecordDto[];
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

export function RetirementEducationScreen({
  client,
  view,
  people,
  subtypes,
  benefits,
  lockEpoch,
  reportingCurrency,
  reportingScale,
  onDataUpdated,
  onLockedError,
  onSelectRow,
}: RetirementEducationScreenProps) {
  const { t, formatMoney, formatDate, formatError } = useI18n();
  const activePeople = useMemo(() => people.filter((p) => !p.archived), [people]);
  const mountedRef = useRef(true);
  const lockEpochRef = useRef(lockEpoch);
  const revealBusyRef = useRef<Set<number>>(new Set());
  const copyBusyRef = useRef<Set<number>>(new Set());
  if (lockEpochRef.current !== lockEpoch) {
    lockEpochRef.current = lockEpoch;
    revealBusyRef.current.clear();
    copyBusyRef.current.clear();
  }
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const [banner, setBanner] = useState<{ kind: "success" | "warning" | "error"; text: string } | null>(
    null,
  );
  const [detailDrafts, setDetailDrafts] = useState<Record<number, DetailDraft>>(() =>
    buildRetirementDetailDrafts(view.rows),
  );
  const [beneficiaryDrafts, setBeneficiaryDrafts] = useState<Record<number, BeneficiaryDraftRow[]>>(
    () => buildRetirementBeneficiaryDrafts(view.rows),
  );
  const [revealedNumbers, setRevealedNumbers] = useState<Record<number, string | null>>({});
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

  // Clear all revealed secrets on lock.
  useEffect(() => {
    setRevealedNumbers({});
  }, [lockEpoch]);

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

  const handleToggleRevealAcctNumber = async (accountId: number) => {
    if (accountId in revealedNumbers) {
      setRevealedNumbers((prev) => {
        const next = { ...prev };
        delete next[accountId];
        return next;
      });
      return;
    }
    if (revealBusyRef.current.has(accountId)) {
      return;
    }
    const epoch = lockEpochRef.current;
    revealBusyRef.current.add(accountId);
    try {
      const res = await client.revealSecret({
        entity: "retirement_education_detail",
        id: accountId,
        field: "account_number",
      });
      if (!mountedRef.current || lockEpochRef.current !== epoch) {
        return;
      }
      setRevealedNumbers((prev) => ({ ...prev, [accountId]: res.value }));
    } catch (err) {
      if (!mountedRef.current || lockEpochRef.current !== epoch) {
        return;
      }
      const ipcErr = normalizeIpcError(err);
      if (ipcErr.code === "locked") {
        onLockedError();
        return;
      }
      setBanner({ kind: "error", text: formatError(ipcErr.code) });
    } finally {
      if (lockEpochRef.current === epoch) {
        revealBusyRef.current.delete(accountId);
      }
    }
  };

  const handleCopyAcctNumber = async (accountId: number) => {
    if (copyBusyRef.current.has(accountId)) {
      return;
    }
    const epoch = lockEpochRef.current;
    copyBusyRef.current.add(accountId);
    try {
      const res = await client.copySecretToClipboard({
        entity: "retirement_education_detail",
        id: accountId,
        field: "account_number",
      });
      if (!mountedRef.current || lockEpochRef.current !== epoch) {
        return;
      }
      if (!res.copied) {
        setBanner({ kind: "error", text: t("secret-copy-failed") });
      } else if (res.auto_clear_supported) {
        setBanner({
          kind: "success",
          text: t("secret-copied-auto-clear", { seconds: res.clear_after_seconds }),
        });
      } else {
        setBanner({
          kind: "warning",
          text: t("secret-copied-manual-clear", { seconds: res.clear_after_seconds }),
        });
      }
    } catch (err) {
      if (!mountedRef.current || lockEpochRef.current !== epoch) {
        return;
      }
      const ipcErr = normalizeIpcError(err);
      if (ipcErr.code === "locked") {
        onLockedError();
        return;
      }
      setBanner({ kind: "error", text: formatError(ipcErr.code) });
    } finally {
      if (lockEpochRef.current === epoch) {
        copyBusyRef.current.delete(accountId);
      }
    }
  };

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
      setRevealedNumbers((prev) => {
        const next = { ...prev };
        delete next[row.account.id];
        return next;
      });
      setBanner({ kind: "success", text: t("ret-detail-saved", { name: row.account.name }) });
      await onDataUpdated();
    } catch (err) {
      const ipcErr = normalizeIpcError(err);
      if (ipcErr.code === "locked") {
        onLockedError();
        return;
      }
      setBanner({ kind: "error", text: formatError(ipcErr.code) });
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
      const ipcErr = normalizeIpcError(err);
      if (ipcErr.code === "locked") {
        onLockedError();
        return;
      }
      setBanner({ kind: "error", text: formatError(ipcErr.code) });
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
      const ipcErr = normalizeIpcError(err);
      if (ipcErr.code === "locked") {
        onLockedError();
        return;
      }
      setBanner({ kind: "error", text: formatError(ipcErr.code) });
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
      const ipcErr = normalizeIpcError(err);
      if (ipcErr.code === "locked") {
        onLockedError();
        return;
      }
      setBanner({ kind: "error", text: formatError(ipcErr.code) });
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
      const ipcErr = normalizeIpcError(err);
      if (ipcErr.code === "locked") {
        onLockedError();
        return;
      }
      setBanner({ kind: "error", text: formatError(ipcErr.code) });
    }
  };

  const handleOpenLogin = async (url: string) => {
    try {
      await client.openLoginUrl(url);
    } catch (err) {
      const ipcErr = normalizeIpcError(err);
      setBanner({ kind: "error", text: formatError(ipcErr.code) });
    }
  };

  const accountRows = useMemo(() => view.rows.map((r) => r.account), [view.rows]);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "12px", flex: 1, minHeight: 0 }}>
      <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", flexWrap: "wrap", gap: "8px" }}>
        <div>
          <h2 style={{ margin: 0 }}>{t("ret-title")}</h2>
          <div className="field-hint">{t("ret-subtitle")}</div>
        </div>
        <span className="tag-badge" data-testid="ret-row-count">
          {t("register-row-count", { count: view.rows.length })}
        </span>
      </div>

      <div className="field-hint">
        {t("ret-education-bucket-note")} {t("ret-room-rule-note")}
      </div>

      {banner && (
        <div className={`banner banner--${banner.kind}`} role="status" data-testid="ret-banner">
          <span>{banner.text}</span>
          <button type="button" className="btn-sm btn-subtle" onClick={() => setBanner(null)}>
            {t("settings-close")}
          </button>
        </div>
      )}

      <div className="investments-layout">
        {/* Left: Retirement & Education Accounts */}
        <section
          className="investments-list"
          aria-label={t("ret-title")}
          data-testid="retirement-list"
        >
          {view.rows.length === 0 ? (
            <div className="banner">{t("ret-empty")}</div>
          ) : (
            view.rows.map((row) => {
              const acct = row.account;
              const scale = acct.currency_scale ?? defaultCurrencyScale(acct.currency);
              const accentColor = acct.is_joint
                ? "var(--color-joint-accent)"
                : acct.primary_owner_color || "var(--accent)";
              const cardStyle = { "--row-owner-accent": accentColor } as CSSProperties;
              const detailDraft = detailDrafts[acct.id];
              const benDrafts = beneficiaryDrafts[acct.id] ?? [];
              const isBusy = busyAccountId === acct.id;

              return (
                <article
                  key={acct.id}
                  className="inv-card"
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

                    <div style={{ display: "flex", gap: "6px" }}>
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
                      <span className="mono-num" style={{ fontWeight: 700 }}>
                        {formatMoney(acct.balance_minor, acct.currency, scale)}
                      </span>
                    </div>

                    <div className="metric-item" data-testid={`ret-ytd-${acct.id}`}>
                      <span className="metric-label">{t("ret-ytd-employee")}</span>
                      <span className="mono-num" style={{ fontWeight: 700 }}>
                        {formatMoney(
                          row.ytd_employee_contributions_minor,
                          reportingCurrency,
                          reportingScale,
                        )}
                      </span>
                    </div>

                    <div className="metric-item" data-testid={`ret-room-${acct.id}`}>
                      <span className="metric-label">{t("ret-shared-room")}</span>
                      <span className="mono-num" style={{ fontWeight: 700 }}>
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
                  <div className="secret-row" style={{ paddingTop: "4px", borderTop: "1px solid var(--separator)" }}>
                    <div>
                      <span className="field-label">{t("ret-account-number")}</span>
                      {acct.last4 && (
                        <span className="field-hint" style={{ marginLeft: "8px" }}>
                          ({t("col-last4")}: {acct.last4})
                        </span>
                      )}
                      <div className="secret-value" data-testid={`ret-acct-number-${acct.id}`}>
                        {!row.has_account_number
                          ? t("balance-unknown-dash")
                          : acct.id in revealedNumbers
                            ? (revealedNumbers[acct.id] ?? t("balance-unknown-dash"))
                            : t("secret-masked")}
                      </div>
                    </div>
                    {row.has_account_number && (
                      <div style={{ display: "flex", gap: "6px" }}>
                        <button
                          type="button"
                          className="btn-sm"
                          onClick={() => void handleToggleRevealAcctNumber(acct.id)}
                        >
                          {acct.id in revealedNumbers ? t("secret-hide") : t("secret-reveal")}
                        </button>
                        <button
                          type="button"
                          className="btn-sm"
                          onClick={() => void handleCopyAcctNumber(acct.id)}
                        >
                          {t("secret-copy")}
                        </button>
                      </div>
                    )}
                  </div>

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

                      <label className="checkbox-field" style={{ alignItems: "center" }}>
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
                        <label className="checkbox-field" style={{ alignItems: "center" }}>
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
                        onClick={() => void handleSaveDetail(row)}
                      >
                        {t("ret-detail-save")}
                      </button>
                    </div>
                  )}

                  {/* Beneficiaries Section */}
                  <div
                    style={{
                      display: "flex",
                      flexDirection: "column",
                      gap: "8px",
                      paddingTop: "8px",
                      borderTop: "1px solid var(--separator)",
                    }}
                  >
                    <div className="secret-row">
                      <strong>{t("ret-beneficiaries-title")}</strong>
                      <div style={{ display: "flex", gap: "6px" }}>
                        {activePeople.length > 0 && (
                          <button
                            type="button"
                            className="btn-sm"
                            disabled={isBusy}
                            onClick={() =>
                              setBeneficiaryDrafts((prev) => ({
                                ...prev,
                                [acct.id]: [
                                  ...(prev[acct.id] ?? []),
                                  { person_id: activePeople[0]!.id, percent: "" },
                                ],
                              }))
                            }
                          >
                            {t("ret-beneficiary-add")}
                          </button>
                        )}
                        <button
                          type="button"
                          className="btn-primary btn-sm"
                          disabled={isBusy}
                          onClick={() => void handleSaveBeneficiaries(row)}
                        >
                          {t("ret-beneficiaries-save")}
                        </button>
                      </div>
                    </div>

                    {row.beneficiaries.length > 0 && (
                      <div className="chip-group" data-testid={`ret-beneficiaries-summary-${acct.id}`}>
                        {row.beneficiaries.map((b) => (
                          <span key={b.id} className="tag-badge">
                            {b.person_name}
                            {b.percent_bps != null ? ` (${formatBpsPercent(b.percent_bps)})` : ""}
                          </span>
                        ))}
                      </div>
                    )}

                    {benDrafts.length === 0 ? (
                      <div className="field-hint">{t("ret-beneficiaries-empty")}</div>
                    ) : (
                      benDrafts.map((bd, idx) => (
                        <div key={idx} className="quotes-form-inline">
                          <select
                            aria-label={`${acct.name} ${t("ret-beneficiary-person")} ${idx + 1}`}
                            value={bd.person_id}
                            disabled={isBusy}
                            onChange={(e) =>
                              setBeneficiaryDrafts((prev) => {
                                const list = [...(prev[acct.id] ?? [])];
                                list[idx] = { ...bd, person_id: Number(e.target.value) };
                                return { ...prev, [acct.id]: list };
                              })
                            }
                          >
                            {activePeople.map((p) => (
                              <option key={p.id} value={p.id}>
                                {p.preferred_name}
                              </option>
                            ))}
                          </select>
                          <input
                            type="text"
                            className="mono-num"
                            style={{ width: "86px" }}
                            aria-label={`${acct.name} ${t("ret-beneficiary-percent")} ${idx + 1}`}
                            placeholder="50"
                            value={bd.percent}
                            disabled={isBusy}
                            onChange={(e) =>
                              setBeneficiaryDrafts((prev) => {
                                const list = [...(prev[acct.id] ?? [])];
                                list[idx] = { ...bd, percent: e.target.value };
                                return { ...prev, [acct.id]: list };
                              })
                            }
                          />
                          <button
                            type="button"
                            className="btn-sm btn-danger"
                            disabled={isBusy}
                            onClick={() =>
                              setBeneficiaryDrafts((prev) => ({
                                ...prev,
                                [acct.id]: (prev[acct.id] ?? []).filter((_, i) => i !== idx),
                              }))
                            }
                          >
                            {t("ret-beneficiary-remove")}
                          </button>
                        </div>
                      ))
                    )}
                  </div>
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

                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "8px" }}>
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

                <div style={{ display: "flex", gap: "6px" }}>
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
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "8px" }}>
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
        footer={view.footer}
        snapshot={view.snapshot}
        rows={accountRows}
        reportingCurrency={reportingCurrency}
        reportingScale={reportingScale}
        isFiltered={true}
      />
    </div>
  );
}
