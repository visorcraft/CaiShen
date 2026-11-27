import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { useI18n } from "@/i18n/I18nProvider";
import {
  minorUnitsToEditableString,
  parseSanitizedDecimalToMinor,
  trySanitizeMoneyInput,
} from "@/i18n/format";
import { normalizeIpcError, type CaiShenClient } from "@/ipc/client";
import type {
  AccountRowDto,
  PersonDto,
  PinnedLinkDto,
  TaxInstallmentDto,
  TaxPaymentDto,
  TaxYearDto,
} from "@/ipc/types";

const PAYMENT_METHOD_KINDS = new Set([
  "checking",
  "savings",
  "cash",
  "gift_card",
  "credit_card",
  "debit_card",
]);

export interface TaxScreenProps {
  client: CaiShenClient;
  taxYears: TaxYearDto[];
  pinnedLinks: PinnedLinkDto[];
  people: PersonDto[];
  accounts: AccountRowDto[];
  today: string;
  lockEpoch: number;
  reportingCurrency: string;
  reportingScale: number;
  onDataUpdated: () => Promise<void>;
  onLockedError: () => void;
}

export function TaxScreen({
  client,
  taxYears,
  pinnedLinks,
  people,
  accounts,
  today,
  lockEpoch,
  reportingCurrency,
  reportingScale,
  onDataUpdated,
  onLockedError,
}: TaxScreenProps) {
  const { locale, t, formatMoney, formatDate, formatError } = useI18n();

  const activePeople = useMemo(() => people.filter((p) => !p.archived), [people]);
  const paymentMethodAccounts = useMemo(
    () => accounts.filter((a) => !a.closed_on && PAYMENT_METHOD_KINDS.has(a.kind)),
    [accounts],
  );
  const mountedRef = useRef(true);
  const lockEpochRef = useRef(lockEpoch);
  const revealBusyRef = useRef<Set<string>>(new Set());
  const copyBusyRef = useRef<Set<string>>(new Set());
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

  const [selectedYearId, setSelectedYearId] = useState<number | null>(taxYears[0]?.id ?? null);
  const [tab, setTab] = useState<"installments" | "payments" | "links">("installments");
  const [banner, setBanner] = useState<{ kind: "success" | "warning" | "error"; text: string } | null>(
    null,
  );
  const [revealedSecrets, setRevealedSecrets] = useState<Record<string, string | null>>({});

  // Create tax year form
  const defaultYear = Number(today.slice(0, 4)) || new Date().getUTCFullYear();
  const [newYearNum, setNewYearNum] = useState(String(defaultYear));
  const [newYearPersonId, setNewYearPersonId] = useState("");
  const [newYearLabel, setNewYearLabel] = useState("");
  const [newYearSeedUs, setNewYearSeedUs] = useState(true);
  const [newYearNotes, setNewYearNotes] = useState("");
  const [yearBusy, setYearBusy] = useState(false);

  // Installment form
  const [editingInstId, setEditingInstId] = useState<number | null>(null);
  const [editingInstVersion, setEditingInstVersion] = useState(1);
  const [instPeriod, setInstPeriod] = useState("");
  const [instDueDate, setInstDueDate] = useState("");
  const [instAmountDue, setInstAmountDue] = useState("");
  const [instNotes, setInstNotes] = useState("");
  const [instBusy, setInstBusy] = useState(false);

  // Payment form
  const [editingPayId, setEditingPayId] = useState<number | null>(null);
  const [editingPayVersion, setEditingPayVersion] = useState(1);
  const [payInstId, setPayInstId] = useState("");
  const [payDate, setPayDate] = useState(today || `${defaultYear}-04-15`);
  const [payAmount, setPayAmount] = useState("");
  const [payFee, setPayFee] = useState("");
  const [payMethodId, setPayMethodId] = useState("");
  const [payProcessor, setPayProcessor] = useState("");
  const [paySiteUrl, setPaySiteUrl] = useState("");
  const [payConf, setPayConf] = useState("");
  const [payClearConf, setPayClearConf] = useState(false);
  const [payEft, setPayEft] = useState("");
  const [payClearEft, setPayClearEft] = useState(false);
  const [payNotes, setPayNotes] = useState("");
  const [payBusy, setPayBusy] = useState(false);

  // Pinned link form
  const [editingLinkId, setEditingLinkId] = useState<number | null>(null);
  const [editingLinkVersion, setEditingLinkVersion] = useState(1);
  const [linkLabel, setLinkLabel] = useState("");
  const [linkUrl, setLinkUrl] = useState("");
  const [linkPersonId, setLinkPersonId] = useState("");
  const [linkAttachYear, setLinkAttachYear] = useState(true);
  const [linkNotes, setLinkNotes] = useState("");
  const [linkBusy, setLinkBusy] = useState(false);

  // Wipe revealed secrets on lock
  useEffect(() => {
    setRevealedSecrets({});
  }, [lockEpoch]);

  useEffect(() => {
    if (taxYears.length === 0) {
      setSelectedYearId(null);
    } else if (selectedYearId === null || !taxYears.some((y) => y.id === selectedYearId)) {
      setSelectedYearId(taxYears[0]!.id);
    }
  }, [taxYears, selectedYearId]);

  const selectedYear = taxYears.find((y) => y.id === selectedYearId) ?? null;

  const handleError = (err: unknown) => {
    const ipcErr = normalizeIpcError(err);
    if (ipcErr.code === "locked") {
      onLockedError();
      return;
    }
    setBanner({ kind: "error", text: formatError(ipcErr.code) });
  };

  const parseReqMoney = (raw: string): string => {
    const sanitized = trySanitizeMoneyInput(raw, locale);
    if (!sanitized.ok || !sanitized.value) throw new Error("invalid_money");
    const parsed = parseSanitizedDecimalToMinor(sanitized.value, reportingScale);
    if (!parsed.ok) throw new Error("invalid_money");
    return parsed.minorUnits;
  };

  const parseOptMoney = (raw: string): string | null => {
    if (!raw.trim()) return null;
    const sanitized = trySanitizeMoneyInput(raw, locale);
    if (!sanitized.ok || !sanitized.value) throw new Error("invalid_money");
    const parsed = parseSanitizedDecimalToMinor(sanitized.value, reportingScale);
    if (!parsed.ok) throw new Error("invalid_money");
    return parsed.minorUnits;
  };

  const handleCreateTaxYear = async (e: FormEvent) => {
    e.preventDefault();
    const yr = Number(newYearNum.trim());
    if (!Number.isInteger(yr) || yr < 1970 || yr > 2200) {
      setBanner({ kind: "error", text: formatError("invalid_constraint") });
      return;
    }
    setYearBusy(true);
    setBanner(null);
    try {
      const created = await client.createTaxYear({
        year: yr,
        person_id: newYearPersonId ? Number(newYearPersonId) : null,
        label: newYearLabel.trim() || null,
        seed_us_quarterly: newYearSeedUs,
        notes: newYearNotes.trim() || null,
      });
      setSelectedYearId(created.id);
      setNewYearLabel("");
      setNewYearNotes("");
      await onDataUpdated();
      setBanner({ kind: "success", text: t("tax-year-created", { year: created.year }) });
    } catch (err) {
      handleError(err);
    } finally {
      setYearBusy(false);
    }
  };

  const handleDeleteTaxYear = async (id: number) => {
    setYearBusy(true);
    setBanner(null);
    try {
      await client.deleteTaxYear(id);
      await onDataUpdated();
      setBanner({ kind: "success", text: t("tax-year-deleted") });
    } catch (err) {
      handleError(err);
    } finally {
      setYearBusy(false);
    }
  };

  const resetInstForm = () => {
    setEditingInstId(null);
    setEditingInstVersion(1);
    setInstPeriod("");
    setInstDueDate("");
    setInstAmountDue("");
    setInstNotes("");
  };

  const startEditInst = (inst: TaxInstallmentDto) => {
    setEditingInstId(inst.id);
    setEditingInstVersion(inst.version);
    setInstPeriod(inst.period_label);
    setInstDueDate(inst.due_date);
    setInstAmountDue(minorUnitsToEditableString(inst.amount_due_minor, reportingScale));
    setInstNotes(inst.notes ?? "");
  };

  const handleSubmitInst = async (e: FormEvent) => {
    e.preventDefault();
    if (!selectedYear || !instPeriod.trim() || !instDueDate.trim()) return;
    setInstBusy(true);
    setBanner(null);
    try {
      const amountDue = parseOptMoney(instAmountDue);
      if (editingInstId !== null) {
        const updated = await client.updateTaxInstallment({
          id: editingInstId,
          expected_version: editingInstVersion,
          period_label: instPeriod.trim(),
          due_date: instDueDate.trim(),
          amount_due_minor: amountDue,
          notes: instNotes.trim() || null,
        });
        resetInstForm();
        await onDataUpdated();
        setBanner({ kind: "success", text: t("tax-inst-updated", { label: updated.period_label }) });
      } else {
        const created = await client.addTaxInstallment({
          tax_year_id: selectedYear.id,
          period_label: instPeriod.trim(),
          due_date: instDueDate.trim(),
          amount_due_minor: amountDue,
          notes: instNotes.trim() || null,
        });
        resetInstForm();
        await onDataUpdated();
        setBanner({ kind: "success", text: t("tax-inst-created", { label: created.period_label }) });
      }
    } catch (err) {
      if (err instanceof Error && err.message === "invalid_money") {
        setBanner({ kind: "error", text: formatError("invalid_money") });
      } else {
        handleError(err);
      }
    } finally {
      setInstBusy(false);
    }
  };

  const handleDeleteInst = async (id: number) => {
    setInstBusy(true);
    setBanner(null);
    try {
      await client.deleteTaxInstallment(id);
      if (editingInstId === id) resetInstForm();
      await onDataUpdated();
      setBanner({ kind: "success", text: t("tax-inst-deleted") });
    } catch (err) {
      handleError(err);
    } finally {
      setInstBusy(false);
    }
  };

  const resetPayForm = () => {
    setEditingPayId(null);
    setEditingPayVersion(1);
    setPayInstId("");
    setPayDate(today || `${defaultYear}-04-15`);
    setPayAmount("");
    setPayFee("");
    setPayMethodId("");
    setPayProcessor("");
    setPaySiteUrl("");
    setPayConf("");
    setPayClearConf(false);
    setPayEft("");
    setPayClearEft(false);
    setPayNotes("");
  };

  const startEditPay = (p: TaxPaymentDto) => {
    setEditingPayId(p.id);
    setEditingPayVersion(p.version);
    setPayInstId(p.installment_id != null ? String(p.installment_id) : "");
    setPayDate(p.paid_on);
    setPayAmount(minorUnitsToEditableString(p.amount_minor, reportingScale));
    setPayFee(
      p.processor_fee_minor !== "0"
        ? minorUnitsToEditableString(p.processor_fee_minor, reportingScale)
        : "",
    );
    setPayMethodId(p.method_account_id != null ? String(p.method_account_id) : "");
    setPayProcessor(p.processor_name ?? "");
    setPaySiteUrl(p.site_url ?? "");
    setPayConf("");
    setPayClearConf(false);
    setPayEft("");
    setPayClearEft(false);
    setPayNotes(p.notes ?? "");
  };

  const handleSubmitPay = async (e: FormEvent) => {
    e.preventDefault();
    if (!selectedYear || !payDate.trim()) return;
    setPayBusy(true);
    setBanner(null);
    try {
      const amountMinor = parseReqMoney(payAmount);
      const feeMinor = parseOptMoney(payFee) ?? "0";
      if (editingPayId !== null) {
        await client.updateTaxPayment({
          id: editingPayId,
          expected_version: editingPayVersion,
          installment_id: payInstId ? Number(payInstId) : null,
          paid_on: payDate.trim(),
          amount_minor: amountMinor,
          processor_fee_minor: feeMinor,
          method_account_id: payMethodId ? Number(payMethodId) : null,
          processor_name: payProcessor.trim() || null,
          site_url: paySiteUrl.trim() || null,
          confirmation_number: payConf.trim() || null,
          clear_confirmation_number: payClearConf,
          eft_number: payEft.trim() || null,
          clear_eft_number: payClearEft,
          notes: payNotes.trim() || null,
        });
        setRevealedSecrets((prev) => {
          const next = { ...prev };
          delete next[`tax_payment:${editingPayId}:confirmation_number`];
          delete next[`tax_payment:${editingPayId}:eft_number`];
          return next;
        });
        resetPayForm();
        await onDataUpdated();
        setBanner({ kind: "success", text: t("tax-pay-updated") });
      } else {
        await client.addTaxPayment({
          tax_year_id: selectedYear.id,
          installment_id: payInstId ? Number(payInstId) : null,
          paid_on: payDate.trim(),
          amount_minor: amountMinor,
          processor_fee_minor: feeMinor,
          method_account_id: payMethodId ? Number(payMethodId) : null,
          processor_name: payProcessor.trim() || null,
          site_url: paySiteUrl.trim() || null,
          confirmation_number: payConf.trim() || null,
          eft_number: payEft.trim() || null,
          notes: payNotes.trim() || null,
        });
        resetPayForm();
        await onDataUpdated();
        setBanner({ kind: "success", text: t("tax-pay-created") });
      }
    } catch (err) {
      if (err instanceof Error && err.message === "invalid_money") {
        setBanner({ kind: "error", text: formatError("invalid_money") });
      } else {
        handleError(err);
      }
    } finally {
      setPayBusy(false);
    }
  };

  const handleDeletePay = async (id: number) => {
    setPayBusy(true);
    setBanner(null);
    try {
      await client.deleteTaxPayment(id);
      if (editingPayId === id) resetPayForm();
      await onDataUpdated();
      setBanner({ kind: "success", text: t("tax-pay-deleted") });
    } catch (err) {
      handleError(err);
    } finally {
      setPayBusy(false);
    }
  };

  const handleToggleSecret = async (paymentId: number, field: "confirmation_number" | "eft_number") => {
    const key = `tax_payment:${paymentId}:${field}`;
    if (key in revealedSecrets) {
      setRevealedSecrets((prev) => {
        const next = { ...prev };
        delete next[key];
        return next;
      });
      return;
    }
    if (revealBusyRef.current.has(key)) {
      return;
    }
    const epoch = lockEpochRef.current;
    revealBusyRef.current.add(key);
    try {
      const res = await client.revealSecret({ entity: "tax_payment", id: paymentId, field });
      if (!mountedRef.current || lockEpochRef.current !== epoch) {
        return;
      }
      setRevealedSecrets((prev) => ({ ...prev, [key]: res.value }));
    } catch (err) {
      if (!mountedRef.current || lockEpochRef.current !== epoch) {
        return;
      }
      handleError(err);
    } finally {
      if (lockEpochRef.current === epoch) {
        revealBusyRef.current.delete(key);
      }
    }
  };

  const handleCopySecret = async (paymentId: number, field: "confirmation_number" | "eft_number") => {
    const key = `tax_payment:${paymentId}:${field}`;
    if (copyBusyRef.current.has(key)) {
      return;
    }
    const epoch = lockEpochRef.current;
    copyBusyRef.current.add(key);
    try {
      const res = await client.copySecretToClipboard({
        entity: "tax_payment",
        id: paymentId,
        field,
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
      handleError(err);
    } finally {
      if (lockEpochRef.current === epoch) {
        copyBusyRef.current.delete(key);
      }
    }
  };

  const resetLinkForm = () => {
    setEditingLinkId(null);
    setEditingLinkVersion(1);
    setLinkLabel("");
    setLinkUrl("");
    setLinkPersonId("");
    setLinkAttachYear(true);
    setLinkNotes("");
  };

  const startEditLink = (lk: PinnedLinkDto) => {
    setEditingLinkId(lk.id);
    setEditingLinkVersion(lk.version);
    setLinkLabel(lk.label);
    setLinkUrl(lk.url);
    setLinkPersonId(lk.person_id != null ? String(lk.person_id) : "");
    setLinkAttachYear(lk.tax_year_id != null);
    setLinkNotes(lk.notes ?? "");
  };

  const handleSubmitLink = async (e: FormEvent) => {
    e.preventDefault();
    if (!linkLabel.trim() || !linkUrl.trim()) return;
    setLinkBusy(true);
    setBanner(null);
    try {
      const taxYearId = linkAttachYear && selectedYear ? selectedYear.id : null;
      if (editingLinkId !== null) {
        const updated = await client.updatePinnedLink({
          id: editingLinkId,
          expected_version: editingLinkVersion,
          label: linkLabel.trim(),
          url: linkUrl.trim(),
          tax_year_id: taxYearId,
          person_id: linkPersonId ? Number(linkPersonId) : null,
          notes: linkNotes.trim() || null,
        });
        resetLinkForm();
        await onDataUpdated();
        setBanner({ kind: "success", text: t("tax-link-updated", { label: updated.label }) });
      } else {
        const created = await client.createPinnedLink({
          label: linkLabel.trim(),
          url: linkUrl.trim(),
          tax_year_id: taxYearId,
          person_id: linkPersonId ? Number(linkPersonId) : null,
          notes: linkNotes.trim() || null,
        });
        resetLinkForm();
        await onDataUpdated();
        setBanner({ kind: "success", text: t("tax-link-created", { label: created.label }) });
      }
    } catch (err) {
      handleError(err);
    } finally {
      setLinkBusy(false);
    }
  };

  const handleDeleteLink = async (id: number) => {
    setLinkBusy(true);
    setBanner(null);
    try {
      await client.deletePinnedLink(id);
      if (editingLinkId === id) resetLinkForm();
      await onDataUpdated();
      setBanner({ kind: "success", text: t("tax-link-deleted") });
    } catch (err) {
      handleError(err);
    } finally {
      setLinkBusy(false);
    }
  };

  const handleOpenExternalUrl = async (url: string) => {
    try {
      await client.openLoginUrl(url);
    } catch (err) {
      handleError(err);
    }
  };

  const yearDisplayName = (y: TaxYearDto): string => {
    const scope = y.person_name ?? t("tax-year-owner-household");
    return y.label ? `${y.year} - ${y.label} (${scope})` : `${y.year} (${scope})`;
  };

  return (
    <section className="screen-shell" data-testid="tax-screen">
      <div className="screen-header">
        <div>
          <h2 className="screen-title">{t("tax-title")}</h2>
          <p className="screen-subtitle">{t("tax-subtitle")}</p>
        </div>

        {taxYears.length > 0 && (
          <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
            <label style={{ display: "inline-flex", alignItems: "center", gap: "6px" }}>
              <span className="field-hint">{t("tax-year-select")}</span>
              <select
                aria-label={t("tax-year-select")}
                value={selectedYear?.id ?? ""}
                onChange={(e) => setSelectedYearId(Number(e.target.value))}
                data-testid="tax-year-selector"
              >
                {taxYears.map((y) => (
                  <option key={y.id} value={y.id}>
                    {yearDisplayName(y)}
                  </option>
                ))}
              </select>
            </label>
            {selectedYear && (
              <button
                type="button"
                className="btn-sm btn-danger"
                disabled={yearBusy}
                onClick={() => void handleDeleteTaxYear(selectedYear.id)}
              >
                {t("nw-action-delete")}
              </button>
            )}
          </div>
        )}
      </div>

      {banner && (
        <div className={`banner banner--${banner.kind}`} role="status" data-testid="tax-banner">
          <span>{banner.text}</span>
          <button type="button" className="btn-sm btn-subtle" onClick={() => setBanner(null)}>
            {t("settings-close")}
          </button>
        </div>
      )}

      {/* Create tax year panel */}
      <form
        className="nw-chart-card"
        onSubmit={(e) => void handleCreateTaxYear(e)}
        data-testid="tax-create-year-form"
      >
        <strong>{t("tax-year-create-title")}</strong>
        <div className="inv-detail-editor" style={{ borderTop: "none", paddingTop: 0 }}>
          <div className="field-group">
            <label htmlFor="tax-yr-num">{t("tax-year-number")}</label>
            <input
              id="tax-yr-num"
              type="number"
              required
              value={newYearNum}
              onChange={(e) => setNewYearNum(e.target.value)}
            />
          </div>
          <div className="field-group">
            <label htmlFor="tax-yr-owner">{t("tax-year-owner")}</label>
            <select
              id="tax-yr-owner"
              value={newYearPersonId}
              onChange={(e) => setNewYearPersonId(e.target.value)}
            >
              <option value="">{t("tax-year-owner-household")}</option>
              {activePeople.map((p) => (
                <option key={p.id} value={String(p.id)}>
                  {p.preferred_name}
                </option>
              ))}
            </select>
          </div>
          <div className="field-group">
            <label htmlFor="tax-yr-label">{t("tax-year-label")}</label>
            <input
              id="tax-yr-label"
              type="text"
              value={newYearLabel}
              onChange={(e) => setNewYearLabel(e.target.value)}
            />
          </div>
          <label className="checkbox-row">
            <input
              type="checkbox"
              checked={newYearSeedUs}
              onChange={(e) => setNewYearSeedUs(e.target.checked)}
            />
            <span>{t("tax-year-seed-us")}</span>
          </label>
          <button type="submit" className="btn-primary" disabled={yearBusy}>
            {t("tax-year-create-submit")}
          </button>
        </div>
      </form>

      {selectedYear ? (
        <>
          {/* Year summary strip */}
          <div className="nw-chart-card" data-testid="tax-year-summary">
            <div className="footer-metrics">
              <div className="metric-item" data-testid="tax-summary-total-due">
                <span className="metric-label">{t("tax-summary-total-due")}</span>
                <span className="metric-value">
                  {selectedYear.has_unknown_installments || selectedYear.total_due_minor == null
                    ? t("tax-unknown")
                    : formatMoney(selectedYear.total_due_minor, reportingCurrency, reportingScale)}
                </span>
                {selectedYear.has_unknown_installments && (
                  <span className="field-hint mono-num">
                    {t("tax-summary-known-due", {
                      amount: formatMoney(
                        selectedYear.known_due_minor,
                        reportingCurrency,
                        reportingScale,
                      ),
                    })}
                  </span>
                )}
              </div>

              <div className="metric-item" data-testid="tax-summary-net-paid">
                <span className="metric-label">{t("tax-summary-net-paid")}</span>
                <span className="metric-value">
                  {formatMoney(selectedYear.total_net_paid_minor, reportingCurrency, reportingScale)}
                </span>
                <span className="field-hint mono-num">
                  {t("tax-summary-gross-paid", {
                    amount: formatMoney(
                      selectedYear.total_gross_paid_minor,
                      reportingCurrency,
                      reportingScale,
                    ),
                  })}
                </span>
              </div>

              <div className="metric-item" data-testid="tax-summary-fees">
                <span className="metric-label">{t("tax-summary-fees")}</span>
                <span className="metric-value">
                  {formatMoney(selectedYear.total_fees_minor, reportingCurrency, reportingScale)}
                </span>
              </div>

              <div className="metric-item" data-testid="tax-summary-remaining">
                <span className="metric-label">{t("tax-summary-remaining")}</span>
                <span className="metric-value">
                  {selectedYear.remaining_due_minor != null
                    ? formatMoney(
                        selectedYear.remaining_due_minor,
                        reportingCurrency,
                        reportingScale,
                      )
                    : t("tax-unknown")}
                </span>
                <span className="field-hint">
                  {t("tax-summary-months-left", { months: selectedYear.months_left })}
                </span>
              </div>

              <div className="metric-item" data-testid="tax-summary-credit">
                <span className="metric-label">{t("tax-summary-credit")}</span>
                <span className="metric-value">
                  {formatMoney(selectedYear.year_credit_minor, reportingCurrency, reportingScale)}
                </span>
              </div>
            </div>
          </div>

          <div className="tab-row" role="tablist" aria-label={t("tax-title")}>
            <button
              type="button"
              role="tab"
              className="tab-btn"
              aria-selected={tab === "installments"}
              onClick={() => setTab("installments")}
            >
              {t("tax-tab-installments")} ({selectedYear.installments.length})
            </button>
            <button
              type="button"
              role="tab"
              className="tab-btn"
              aria-selected={tab === "payments"}
              onClick={() => setTab("payments")}
            >
              {t("tax-tab-payments")} ({selectedYear.payments.length})
            </button>
            <button
              type="button"
              role="tab"
              className="tab-btn"
              aria-selected={tab === "links"}
              onClick={() => setTab("links")}
            >
              {t("tax-tab-links")} ({pinnedLinks.length})
            </button>
          </div>

          <div className="nw-scroll">
            {tab === "installments" && (
              <>
                <form
                  className="nw-chart-card"
                  onSubmit={(e) => void handleSubmitInst(e)}
                  data-testid="tax-inst-form"
                >
                  <strong>
                    {editingInstId !== null ? t("tax-inst-edit-title") : t("tax-inst-add-title")}
                  </strong>
                  <div className="inv-detail-editor" style={{ borderTop: "none", paddingTop: 0 }}>
                    <div className="field-group">
                      <label htmlFor="tax-inst-period">{t("tax-inst-period")}</label>
                      <input
                        id="tax-inst-period"
                        type="text"
                        required
                        value={instPeriod}
                        onChange={(e) => setInstPeriod(e.target.value)}
                      />
                    </div>
                    <div className="field-group">
                      <label htmlFor="tax-inst-due">{t("tax-inst-due-date")}</label>
                      <input
                        id="tax-inst-due"
                        type="text"
                        required
                        placeholder="YYYY-MM-DD"
                        value={instDueDate}
                        onChange={(e) => setInstDueDate(e.target.value)}
                      />
                    </div>
                    <div className="field-group">
                      <label htmlFor="tax-inst-amt">{t("tax-inst-amount-due")}</label>
                      <input
                        id="tax-inst-amt"
                        type="text"
                        value={instAmountDue}
                        onChange={(e) => setInstAmountDue(e.target.value)}
                      />
                    </div>
                    <div className="field-group">
                      <label htmlFor="tax-inst-notes">{t("col-notes")}</label>
                      <input
                        id="tax-inst-notes"
                        type="text"
                        value={instNotes}
                        onChange={(e) => setInstNotes(e.target.value)}
                      />
                    </div>
                    <button type="submit" className="btn-primary" disabled={instBusy}>
                      {t("dialog-save")}
                    </button>
                    {editingInstId !== null && (
                      <button type="button" onClick={resetInstForm}>
                        {t("dialog-cancel")}
                      </button>
                    )}
                  </div>
                </form>

                {selectedYear.installments.length === 0 ? (
                  <div className="empty-state">{t("tax-inst-empty")}</div>
                ) : (
                  selectedYear.installments.map((inst) => (
                    <article
                      key={inst.id}
                      className="inv-card"
                      data-testid={`tax-inst-row-${inst.id}`}
                    >
                      <div className="inv-card-header">
                        <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
                          <strong>{inst.period_label}</strong>
                          <span className="tag-badge mono-num">{formatDate(inst.due_date)}</span>
                          <span
                            className={`status-badge ${
                              inst.settled ? "status-badge--fresh" : "status-badge--unknown"
                            }`}
                            data-testid={`tax-inst-status-${inst.id}`}
                          >
                            <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
                              {inst.settled ? (
                                <circle cx="5" cy="5" r="4" fill="currentColor" />
                              ) : (
                                <rect
                                  x="2"
                                  y="2"
                                  width="6"
                                  height="6"
                                  fill="none"
                                  stroke="currentColor"
                                  strokeWidth="1.5"
                                />
                              )}
                            </svg>
                            <span>
                              {inst.settled ? t("tax-inst-settled") : t("tax-inst-not-settled")}
                            </span>
                          </span>
                        </div>
                        <div style={{ display: "flex", gap: "6px" }}>
                          <button
                            type="button"
                            className="btn-sm"
                            onClick={() => startEditInst(inst)}
                          >
                            {t("lp-prop-edit-btn")}
                          </button>
                          <button
                            type="button"
                            className="btn-sm btn-danger"
                            disabled={instBusy}
                            onClick={() => void handleDeleteInst(inst.id)}
                          >
                            {t("nw-action-delete")}
                          </button>
                        </div>
                      </div>

                      <div className="inv-amounts-row">
                        <div>
                          <div className="metric-label">{t("tax-inst-amount-due")}</div>
                          <div className="mono-num" data-testid={`tax-inst-due-${inst.id}`}>
                            {inst.amount_due_minor != null
                              ? formatMoney(inst.amount_due_minor, reportingCurrency, reportingScale)
                              : t("tax-unknown")}
                          </div>
                        </div>
                        <div>
                          <div className="metric-label">{t("tax-inst-allocated-net")}</div>
                          <div className="mono-num" data-testid={`tax-inst-alloc-${inst.id}`}>
                            {formatMoney(inst.allocated_net_minor, reportingCurrency, reportingScale)}
                          </div>
                          <div className="field-hint mono-num">
                            {t("tax-inst-linked-unlinked", {
                              linked: formatMoney(
                                inst.linked_net_minor,
                                reportingCurrency,
                                reportingScale,
                              ),
                              unlinked: formatMoney(
                                inst.unlinked_applied_minor,
                                reportingCurrency,
                                reportingScale,
                              ),
                            })}
                          </div>
                        </div>
                        <div>
                          <div className="metric-label">{t("tax-inst-remainder")}</div>
                          <div
                            className="mono-num"
                            style={{ fontWeight: 700 }}
                            data-testid={`tax-inst-rem-${inst.id}`}
                          >
                            {inst.remainder_minor != null
                              ? formatMoney(inst.remainder_minor, reportingCurrency, reportingScale)
                              : t("tax-unknown")}
                          </div>
                        </div>
                      </div>
                    </article>
                  ))
                )}
              </>
            )}

            {tab === "payments" && (
              <>
                <form
                  className="nw-chart-card"
                  onSubmit={(e) => void handleSubmitPay(e)}
                  data-testid="tax-pay-form"
                >
                  <strong>
                    {editingPayId !== null ? t("tax-pay-edit-title") : t("tax-pay-add-title")}
                  </strong>
                  <div className="inv-detail-editor" style={{ borderTop: "none", paddingTop: 0 }}>
                    <div className="field-group">
                      <label htmlFor="tax-pay-inst">{t("tax-pay-installment")}</label>
                      <select
                        id="tax-pay-inst"
                        value={payInstId}
                        onChange={(e) => setPayInstId(e.target.value)}
                      >
                        <option value="">{t("tax-pay-installment-unlinked")}</option>
                        {selectedYear.installments.map((inst) => (
                          <option key={inst.id} value={String(inst.id)}>
                            {inst.period_label} ({inst.due_date})
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="field-group">
                      <label htmlFor="tax-pay-date">{t("tax-pay-date")}</label>
                      <input
                        id="tax-pay-date"
                        type="text"
                        required
                        placeholder="YYYY-MM-DD"
                        value={payDate}
                        onChange={(e) => setPayDate(e.target.value)}
                      />
                    </div>
                    <div className="field-group">
                      <label htmlFor="tax-pay-amount">{t("tax-pay-amount")}</label>
                      <input
                        id="tax-pay-amount"
                        type="text"
                        required
                        value={payAmount}
                        onChange={(e) => setPayAmount(e.target.value)}
                      />
                    </div>
                    <div className="field-group">
                      <label htmlFor="tax-pay-fee">{t("tax-pay-fee")}</label>
                      <input
                        id="tax-pay-fee"
                        type="text"
                        value={payFee}
                        onChange={(e) => setPayFee(e.target.value)}
                      />
                    </div>
                    <div className="field-group">
                      <label htmlFor="tax-pay-method">{t("tax-pay-method")}</label>
                      <select
                        id="tax-pay-method"
                        value={payMethodId}
                        onChange={(e) => setPayMethodId(e.target.value)}
                      >
                        <option value="">{t("lp-loan-linked-none")}</option>
                        {paymentMethodAccounts.map((a) => (
                          <option key={a.id} value={String(a.id)}>
                            {a.name}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="field-group">
                      <label htmlFor="tax-pay-proc">{t("tax-pay-processor")}</label>
                      <input
                        id="tax-pay-proc"
                        type="text"
                        value={payProcessor}
                        onChange={(e) => setPayProcessor(e.target.value)}
                      />
                    </div>
                    <div className="field-group">
                      <label htmlFor="tax-pay-url">{t("tax-pay-site-url")}</label>
                      <input
                        id="tax-pay-url"
                        type="url"
                        value={paySiteUrl}
                        onChange={(e) => setPaySiteUrl(e.target.value)}
                      />
                    </div>
                    <div className="field-group">
                      <label htmlFor="tax-pay-conf">{t("tax-pay-conf-input")}</label>
                      <input
                        id="tax-pay-conf"
                        type="password"
                        autoComplete="off"
                        value={payConf}
                        onChange={(e) => setPayConf(e.target.value)}
                      />
                      {editingPayId !== null && (
                        <label className="checkbox-row">
                          <input
                            type="checkbox"
                            checked={payClearConf}
                            onChange={(e) => setPayClearConf(e.target.checked)}
                          />
                          <span>{t("tax-pay-conf-clear")}</span>
                        </label>
                      )}
                    </div>
                    <div className="field-group">
                      <label htmlFor="tax-pay-eft">{t("tax-pay-eft-input")}</label>
                      <input
                        id="tax-pay-eft"
                        type="password"
                        autoComplete="off"
                        value={payEft}
                        onChange={(e) => setPayEft(e.target.value)}
                      />
                      {editingPayId !== null && (
                        <label className="checkbox-row">
                          <input
                            type="checkbox"
                            checked={payClearEft}
                            onChange={(e) => setPayClearEft(e.target.checked)}
                          />
                          <span>{t("tax-pay-eft-clear")}</span>
                        </label>
                      )}
                    </div>
                    <div className="field-group">
                      <label htmlFor="tax-pay-notes">{t("col-notes")}</label>
                      <input
                        id="tax-pay-notes"
                        type="text"
                        value={payNotes}
                        onChange={(e) => setPayNotes(e.target.value)}
                      />
                    </div>
                    <button type="submit" className="btn-primary" disabled={payBusy}>
                      {t("dialog-save")}
                    </button>
                    {editingPayId !== null && (
                      <button type="button" onClick={resetPayForm}>
                        {t("dialog-cancel")}
                      </button>
                    )}
                  </div>
                </form>

                {selectedYear.payments.length === 0 ? (
                  <div className="empty-state">{t("tax-pay-empty")}</div>
                ) : (
                  selectedYear.payments.map((p) => {
                    const confKey = `tax_payment:${p.id}:confirmation_number`;
                    const eftKey = `tax_payment:${p.id}:eft_number`;
                    const confRevealed = confKey in revealedSecrets;
                    const eftRevealed = eftKey in revealedSecrets;
                    return (
                      <article
                        key={p.id}
                        className="inv-card"
                        data-testid={`tax-pay-row-${p.id}`}
                      >
                        <div className="inv-card-header">
                          <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
                            <strong className="mono-num">{formatDate(p.paid_on)}</strong>
                            <span className="tag-badge">
                              {p.installment_label ?? t("tax-pay-installment-unlinked")}
                            </span>
                            {p.method_account_name && (
                              <span className="tag-badge">{p.method_account_name}</span>
                            )}
                            {p.processor_name && (
                              <span className="tag-badge">{p.processor_name}</span>
                            )}
                          </div>
                          <div style={{ display: "flex", gap: "6px" }}>
                            {p.site_url && (
                              <button
                                type="button"
                                className="btn-sm"
                                onClick={() => void handleOpenExternalUrl(p.site_url!)}
                              >
                                {t("bgt-link-open")}
                              </button>
                            )}
                            <button
                              type="button"
                              className="btn-sm"
                              onClick={() => startEditPay(p)}
                            >
                              {t("lp-prop-edit-btn")}
                            </button>
                            <button
                              type="button"
                              className="btn-sm btn-danger"
                              disabled={payBusy}
                              onClick={() => void handleDeletePay(p.id)}
                            >
                              {t("nw-action-delete")}
                            </button>
                          </div>
                        </div>

                        <div className="inv-amounts-row">
                          <div>
                            <div className="metric-label">{t("tax-pay-amount")}</div>
                            <div className="mono-num">
                              {formatMoney(p.amount_minor, reportingCurrency, reportingScale)}
                            </div>
                          </div>
                          <div>
                            <div className="metric-label">{t("tax-pay-fee")}</div>
                            <div className="mono-num" data-testid={`tax-pay-fee-${p.id}`}>
                              {formatMoney(
                                p.processor_fee_minor,
                                reportingCurrency,
                                reportingScale,
                              )}
                            </div>
                          </div>
                          <div>
                            <div className="metric-label">{t("tax-pay-net")}</div>
                            <div
                              className="mono-num"
                              style={{ fontWeight: 700 }}
                              data-testid={`tax-pay-net-${p.id}`}
                            >
                              {formatMoney(p.net_minor, reportingCurrency, reportingScale)}
                            </div>
                          </div>
                        </div>

                        <div className="secret-box">
                          <div className="secret-row">
                            <span>
                              <strong>{t("tax-pay-conf")}:</strong>{" "}
                              <span className="secret-value" data-testid={`tax-pay-conf-${p.id}`}>
                                {confRevealed
                                  ? (revealedSecrets[confKey] ?? t("detail-notes-empty"))
                                  : p.has_confirmation_number
                                    ? t("secret-masked")
                                    : t("detail-notes-empty")}
                              </span>
                            </span>
                            {p.has_confirmation_number && (
                              <div style={{ display: "flex", gap: "6px" }}>
                                <button
                                  type="button"
                                  className="btn-sm"
                                  data-testid={`reveal-tax-conf-${p.id}`}
                                  onClick={() =>
                                    void handleToggleSecret(p.id, "confirmation_number")
                                  }
                                >
                                  {confRevealed ? t("secret-hide") : t("secret-reveal")}
                                </button>
                                <button
                                  type="button"
                                  className="btn-sm"
                                  onClick={() =>
                                    void handleCopySecret(p.id, "confirmation_number")
                                  }
                                >
                                  {t("secret-copy")}
                                </button>
                              </div>
                            )}
                          </div>

                          <div className="secret-row">
                            <span>
                              <strong>{t("tax-pay-eft")}:</strong>{" "}
                              <span className="secret-value" data-testid={`tax-pay-eft-${p.id}`}>
                                {eftRevealed
                                  ? (revealedSecrets[eftKey] ?? t("detail-notes-empty"))
                                  : p.has_eft_number
                                    ? t("secret-masked")
                                    : t("detail-notes-empty")}
                              </span>
                            </span>
                            {p.has_eft_number && (
                              <div style={{ display: "flex", gap: "6px" }}>
                                <button
                                  type="button"
                                  className="btn-sm"
                                  data-testid={`reveal-tax-eft-${p.id}`}
                                  onClick={() => void handleToggleSecret(p.id, "eft_number")}
                                >
                                  {eftRevealed ? t("secret-hide") : t("secret-reveal")}
                                </button>
                                <button
                                  type="button"
                                  className="btn-sm"
                                  onClick={() => void handleCopySecret(p.id, "eft_number")}
                                >
                                  {t("secret-copy")}
                                </button>
                              </div>
                            )}
                          </div>
                        </div>
                      </article>
                    );
                  })
                )}
              </>
            )}

            {tab === "links" && (
              <>
                <form
                  className="nw-chart-card"
                  onSubmit={(e) => void handleSubmitLink(e)}
                  data-testid="tax-link-form"
                >
                  <strong>
                    {editingLinkId !== null ? t("tax-link-edit-title") : t("tax-link-add-title")}
                  </strong>
                  <div className="inv-detail-editor" style={{ borderTop: "none", paddingTop: 0 }}>
                    <div className="field-group">
                      <label htmlFor="tax-lk-label">{t("tax-link-label")}</label>
                      <input
                        id="tax-lk-label"
                        type="text"
                        required
                        value={linkLabel}
                        onChange={(e) => setLinkLabel(e.target.value)}
                      />
                    </div>
                    <div className="field-group">
                      <label htmlFor="tax-lk-url">{t("tax-link-url")}</label>
                      <input
                        id="tax-lk-url"
                        type="url"
                        required
                        value={linkUrl}
                        onChange={(e) => setLinkUrl(e.target.value)}
                      />
                    </div>
                    <div className="field-group">
                      <label htmlFor="tax-lk-person">{t("tax-link-person")}</label>
                      <select
                        id="tax-lk-person"
                        value={linkPersonId}
                        onChange={(e) => setLinkPersonId(e.target.value)}
                      >
                        <option value="">{t("lp-loan-linked-none")}</option>
                        {activePeople.map((p) => (
                          <option key={p.id} value={String(p.id)}>
                            {p.preferred_name}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="field-group">
                      <label htmlFor="tax-lk-notes">{t("col-notes")}</label>
                      <input
                        id="tax-lk-notes"
                        type="text"
                        value={linkNotes}
                        onChange={(e) => setLinkNotes(e.target.value)}
                      />
                    </div>
                    <label className="checkbox-row">
                      <input
                        type="checkbox"
                        checked={linkAttachYear}
                        onChange={(e) => setLinkAttachYear(e.target.checked)}
                      />
                      <span>{t("tax-link-scope-year")}</span>
                    </label>
                    <button type="submit" className="btn-primary" disabled={linkBusy}>
                      {t("dialog-save")}
                    </button>
                    {editingLinkId !== null && (
                      <button type="button" onClick={resetLinkForm}>
                        {t("dialog-cancel")}
                      </button>
                    )}
                  </div>
                </form>

                {pinnedLinks.length === 0 ? (
                  <div className="empty-state">{t("tax-link-empty")}</div>
                ) : (
                  pinnedLinks.map((lk) => (
                    <article
                      key={lk.id}
                      className="inv-card"
                      data-testid={`tax-pinned-link-${lk.id}`}
                    >
                      <div className="inv-card-header">
                        <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
                          <strong>{lk.label}</strong>
                          <span className="field-hint mono-num">{lk.url}</span>
                          {lk.person_name && <span className="tag-badge">{lk.person_name}</span>}
                        </div>
                        <div style={{ display: "flex", gap: "6px" }}>
                          <button
                            type="button"
                            className="btn-sm"
                            onClick={() => void handleOpenExternalUrl(lk.url)}
                          >
                            {t("bgt-link-open")}
                          </button>
                          <button
                            type="button"
                            className="btn-sm"
                            onClick={() => startEditLink(lk)}
                          >
                            {t("lp-prop-edit-btn")}
                          </button>
                          <button
                            type="button"
                            className="btn-sm btn-danger"
                            disabled={linkBusy}
                            onClick={() => void handleDeleteLink(lk.id)}
                          >
                            {t("nw-action-delete")}
                          </button>
                        </div>
                      </div>
                      {lk.notes && <div className="field-hint">{lk.notes}</div>}
                    </article>
                  ))
                )}
              </>
            )}
          </div>
        </>
      ) : (
        <div className="empty-state">{t("tax-years-empty")}</div>
      )}
    </section>
  );
}
