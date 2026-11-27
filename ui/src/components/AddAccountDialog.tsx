import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { useI18n } from "@/i18n/I18nProvider";
import { parseSanitizedDecimalToMinor, trySanitizeMoneyInput } from "@/i18n/format";
import { IpcClientError, normalizeIpcError, type CaiShenClient } from "@/ipc/client";
import type {
  AccountKind,
  AccountRowDto,
  AccountSubtypeDto,
  BucketCode,
  CurrencyDto,
  PersonDto,
} from "@/ipc/types";
import { localizeBucket, localizeKind } from "./StalenessBadge";
import { useDialogA11y } from "./useDialogA11y";

const ACCOUNT_KINDS: readonly AccountKind[] = [
  "credit_card",
  "checking",
  "savings",
  "cash",
  "gift_card",
  "debit_card",
  "brokerage",
  "crypto_exchange",
  "crypto_wallet",
  "receivable",
  "expected_inflow",
  "other_asset",
  "retirement",
  "education",
  "loan",
];

const BUCKETS: readonly BucketCode[] = [
  "cash",
  "invested",
  "retirement",
  "real_estate",
  "other_asset",
  "liability",
];

function defaultBucketForKind(kind: AccountKind): BucketCode {
  if (kind === "credit_card" || kind === "loan") {
    return "liability";
  }
  if (kind === "checking" || kind === "savings" || kind === "cash" || kind === "gift_card" || kind === "debit_card") {
    return "cash";
  }
  if (kind === "retirement" || kind === "education") {
    return "retirement";
  }
  if (kind === "other_asset") {
    return "other_asset";
  }
  return "invested";
}

export interface AddAccountDialogProps {
  open: boolean;
  client: CaiShenClient;
  people: PersonDto[];
  currencies?: CurrencyDto[];
  subtypes?: AccountSubtypeDto[];
  defaultCurrency: string;
  onClose: () => void;
  onCreated: (row: AccountRowDto) => void;
  onLockedError: () => void;
}

export function AddAccountDialog({
  open,
  client,
  people,
  currencies = [],
  subtypes = [],
  defaultCurrency,
  onClose,
  onCreated,
  onLockedError,
}: AddAccountDialogProps) {
  const { locale, t, formatError, sanitizeMoneyInput } = useI18n();
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const activePeople = useMemo(() => people.filter((p) => !p.archived), [people]);

  useDialogA11y({ open, containerRef: dialogRef, onClose });

  const [name, setName] = useState("");
  const [kind, setKind] = useState<AccountKind>("credit_card");
  const [subtype, setSubtype] = useState("");
  const [bucket, setBucket] = useState<BucketCode>("liability");
  const [primaryOwnerId, setPrimaryOwnerId] = useState<number>(activePeople[0]?.id ?? 0);
  const [additionalOwnerIds, setAdditionalOwnerIds] = useState<number[]>([]);
  const [currency, setCurrency] = useState(defaultCurrency || "USD");
  const [creditLimitInput, setCreditLimitInput] = useState("");
  const [annualFeeInput, setAnnualFeeInput] = useState("");
  const [dueDay, setDueDay] = useState("");
  const [closeDay, setCloseDay] = useState("");
  const [last4, setLast4] = useState("");
  const [loginUrl, setLoginUrl] = useState("");
  const [loginUsername, setLoginUsername] = useState("");
  const [notes, setNotes] = useState("");
  const [secretNote, setSecretNote] = useState("");
  const [business, setBusiness] = useState(false);
  const [businessTouched, setBusinessTouched] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setBusinessTouched(false);
      setErrorText(null);
    }
  }, [open]);

  useEffect(() => {
    if (open && activePeople.length > 0 && !activePeople.some((p) => p.id === primaryOwnerId)) {
      setPrimaryOwnerId(activePeople[0]!.id);
    }
  }, [open, activePeople, primaryOwnerId]);

  // SPEC.md section 8: Business defaults ON when any selected owner is an entity, unless manually overridden.
  useEffect(() => {
    if (!open || businessTouched) {
      return;
    }
    const selectedIds = [primaryOwnerId, ...additionalOwnerIds];
    const hasEntityOwner = selectedIds.some(
      (id) => activePeople.find((p) => p.id === id)?.kind === "entity",
    );
    setBusiness(hasEntityOwner);
  }, [open, primaryOwnerId, additionalOwnerIds, activePeople, businessTouched]);

  if (!open) {
    return null;
  }

  const toggleAdditionalOwner = (id: number) => {
    setAdditionalOwnerIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !primaryOwnerId) {
      return;
    }
    setSubmitting(true);
    setErrorText(null);
    const currencyCode = currency.trim().toUpperCase() || "USD";

    try {
      const matchedCurrency = currencies.find(
        (c) => c.code.trim().toUpperCase() === currencyCode,
      );
      let creditLimitMinor: string | null = null;
      let annualFeeMinor: string | null = null;

      if (matchedCurrency) {
        const parseLocalOpt = (raw: string): string | null => {
          if (!raw.trim()) return null;
          const sanitized = trySanitizeMoneyInput(raw, locale);
          if (!sanitized.ok || !sanitized.value) {
            throw new IpcClientError("invalid_money");
          }
          const parsed = parseSanitizedDecimalToMinor(sanitized.value, matchedCurrency.scale);
          if (!parsed.ok) {
            throw new IpcClientError("invalid_money");
          }
          return parsed.minorUnits;
        };
        creditLimitMinor = parseLocalOpt(creditLimitInput);
        annualFeeMinor = parseLocalOpt(annualFeeInput);
      } else {
        [creditLimitMinor, annualFeeMinor] = await Promise.all([
          creditLimitInput.trim()
            ? client.parseMoneyInput(sanitizeMoneyInput(creditLimitInput), currencyCode)
            : Promise.resolve(null),
          annualFeeInput.trim()
            ? client.parseMoneyInput(sanitizeMoneyInput(annualFeeInput), currencyCode)
            : Promise.resolve(null),
        ]);
      }

      const created = await client.createAccount({
        name: name.trim(),
        kind,
        subtype: subtype.trim() || null,
        primary_owner_id: primaryOwnerId,
        additional_owner_ids: additionalOwnerIds.filter((id) => id !== primaryOwnerId),
        currency: currencyCode,
        bucket,
        credit_limit_minor: creditLimitMinor,
        annual_fee_minor: annualFeeMinor,
        due_day: dueDay.trim() ? Number(dueDay) : null,
        statement_close_day: closeDay.trim() ? Number(closeDay) : null,
        login_url: loginUrl.trim() || null,
        login_username: loginUsername.trim() || null,
        notes: notes.trim() || null,
        secret_note: secretNote.trim() || null,
        last4: last4.trim() || null,
        business,
      });

      setName("");
      setSubtype("");
      setCreditLimitInput("");
      setAnnualFeeInput("");
      setDueDay("");
      setCloseDay("");
      setLast4("");
      setLoginUrl("");
      setLoginUsername("");
      setNotes("");
      setSecretNote("");
      setAdditionalOwnerIds([]);
      onCreated(created);
      onClose();
    } catch (err) {
      const ipcErr = normalizeIpcError(err);
      if (ipcErr.code === "locked") {
        onLockedError();
        return;
      }
      setErrorText(formatError(ipcErr.code));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      ref={dialogRef}
      tabIndex={-1}
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="add-account-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
    >
      <div className="modal-card">
        <div className="modal-header">
          <h2 id="add-account-title">{t("dialog-account-title")}</h2>
          <button type="button" onClick={onClose}>
            {t("dialog-cancel")}
          </button>
        </div>

        {errorText && (
          <div className="banner banner--error" role="alert">
            <span>{errorText}</span>
          </div>
        )}

        {activePeople.length === 0 ? (
          <div className="banner banner--warning">{t("dialog-account-need-person")}</div>
        ) : (
          <form className="form-grid" onSubmit={(e) => void handleSubmit(e)}>
            <div className="field">
              <label className="field-label" htmlFor="acct-name">
                {t("dialog-account-name")}
              </label>
              <input
                id="acct-name"
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </div>

            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "10px" }}>
              <div className="field">
                <label className="field-label" htmlFor="acct-kind">
                  {t("dialog-account-kind")}
                </label>
                <select
                  id="acct-kind"
                  value={kind}
                  onChange={(e) => {
                    const nextKind = e.target.value as AccountKind;
                    setKind(nextKind);
                    setSubtype("");
                    setBucket(defaultBucketForKind(nextKind));
                  }}
                >
                  {ACCOUNT_KINDS.map((k) => (
                    <option key={k} value={k}>
                      {localizeKind(k, t)}
                    </option>
                  ))}
                </select>
              </div>

              <div className="field">
                <label className="field-label" htmlFor="acct-bucket">
                  {t("dialog-account-bucket")}
                </label>
                <select
                  id="acct-bucket"
                  value={bucket}
                  onChange={(e) => setBucket(e.target.value as BucketCode)}
                >
                  {BUCKETS.map((b) => (
                    <option key={b} value={b}>
                      {localizeBucket(b, t)}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {(kind === "retirement" || kind === "education" || kind === "loan") && (
              <div className="field">
                <label className="field-label" htmlFor="acct-subtype">
                  {t("dialog-account-subtype")}
                </label>
                <select
                  id="acct-subtype"
                  value={subtype}
                  onChange={(e) => setSubtype(e.target.value)}
                >
                  <option value="">{t("ret-custodian-none")}</option>
                  {kind === "loan" ? (
                    <>
                      <option value="mortgage">{t("lp-loan-subtype-mortgage")}</option>
                      <option value="auto">{t("lp-loan-subtype-auto")}</option>
                      <option value="student">{t("lp-loan-subtype-student")}</option>
                      <option value="personal">{t("lp-loan-subtype-personal")}</option>
                      <option value="other">{t("lp-loan-subtype-other")}</option>
                    </>
                  ) : (
                    subtypes
                      .filter((s) => s.account_kind === kind)
                      .map((s) => (
                        <option key={s.id} value={s.code}>
                          {s.label}
                        </option>
                      ))
                  )}
                </select>
              </div>
            )}

            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "10px" }}>
              <div className="field">
                <label className="field-label" htmlFor="acct-primary-owner">
                  {t("dialog-account-primary-owner")}
                </label>
                <select
                  id="acct-primary-owner"
                  value={primaryOwnerId}
                  onChange={(e) => setPrimaryOwnerId(Number(e.target.value))}
                >
                  {activePeople.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.preferred_name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="field">
                <label className="field-label" htmlFor="acct-currency">
                  {t("dialog-account-currency")}
                </label>
                <input
                  id="acct-currency"
                  type="text"
                  list="acct-registered-currencies"
                  value={currency}
                  onChange={(e) => setCurrency(e.target.value)}
                />
                <datalist id="acct-registered-currencies">
                  {currencies.map((c) => (
                    <option key={c.code} value={c.code} />
                  ))}
                </datalist>
              </div>
            </div>

            {activePeople.length > 1 && (
              <div className="field">
                <span className="field-label">{t("dialog-account-additional-owners")}</span>
                <div className="chip-group">
                  {activePeople
                    .filter((p) => p.id !== primaryOwnerId)
                    .map((p) => (
                      <label key={p.id} className="checkbox-field" style={{ alignItems: "center" }}>
                        <input
                          type="checkbox"
                          checked={additionalOwnerIds.includes(p.id)}
                          onChange={() => toggleAdditionalOwner(p.id)}
                        />
                        <span>{p.preferred_name}</span>
                      </label>
                    ))}
                </div>
              </div>
            )}

            {kind === "credit_card" && (
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "10px" }}>
                <div className="field">
                  <label className="field-label" htmlFor="acct-limit">
                    {t("dialog-account-credit-limit")}
                  </label>
                  <input
                    id="acct-limit"
                    type="text"
                    className="mono-num"
                    value={creditLimitInput}
                    onChange={(e) => setCreditLimitInput(e.target.value)}
                  />
                </div>
                <div className="field">
                  <label className="field-label" htmlFor="acct-fee">
                    {t("dialog-account-annual-fee")}
                  </label>
                  <input
                    id="acct-fee"
                    type="text"
                    className="mono-num"
                    value={annualFeeInput}
                    onChange={(e) => setAnnualFeeInput(e.target.value)}
                  />
                </div>
                <div className="field">
                  <label className="field-label" htmlFor="acct-due-day">
                    {t("dialog-account-due-day")}
                  </label>
                  <input
                    id="acct-due-day"
                    type="number"
                    min={1}
                    max={31}
                    value={dueDay}
                    onChange={(e) => setDueDay(e.target.value)}
                  />
                </div>
                <div className="field">
                  <label className="field-label" htmlFor="acct-close-day">
                    {t("dialog-account-close-day")}
                  </label>
                  <input
                    id="acct-close-day"
                    type="number"
                    min={1}
                    max={31}
                    value={closeDay}
                    onChange={(e) => setCloseDay(e.target.value)}
                  />
                </div>
              </div>
            )}

            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "10px" }}>
              <div className="field">
                <label className="field-label" htmlFor="acct-last4">
                  {t("dialog-account-last4")}
                </label>
                <input
                  id="acct-last4"
                  type="text"
                  maxLength={8}
                  value={last4}
                  onChange={(e) => setLast4(e.target.value)}
                />
              </div>
              <div className="field">
                <label className="field-label" htmlFor="acct-login-user">
                  {t("dialog-account-login-username")}
                </label>
                <input
                  id="acct-login-user"
                  type="text"
                  value={loginUsername}
                  onChange={(e) => setLoginUsername(e.target.value)}
                />
              </div>
            </div>

            <div className="field">
              <label className="field-label" htmlFor="acct-login-url">
                {t("dialog-account-login-url")}
              </label>
              <input
                id="acct-login-url"
                type="url"
                value={loginUrl}
                onChange={(e) => setLoginUrl(e.target.value)}
              />
            </div>

            <div className="field">
              <label className="field-label" htmlFor="acct-notes">
                {t("dialog-account-notes")}
              </label>
              <textarea
                id="acct-notes"
                rows={2}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
              />
            </div>

            <div className="field">
              <label className="field-label" htmlFor="acct-secret-note">
                {t("dialog-account-secret-note")}
              </label>
              <textarea
                id="acct-secret-note"
                rows={2}
                value={secretNote}
                onChange={(e) => setSecretNote(e.target.value)}
              />
            </div>

            <label className="checkbox-field" style={{ alignItems: "center" }}>
              <input
                type="checkbox"
                checked={business}
                onChange={(e) => {
                  setBusinessTouched(true);
                  setBusiness(e.target.checked);
                }}
              />
              <span>{t("dialog-account-business")}</span>
            </label>

            <div className="modal-footer">
              <button type="button" onClick={onClose}>
                {t("dialog-cancel")}
              </button>
              <button type="submit" className="btn-primary" disabled={submitting || !name.trim()}>
                {t("dialog-save")}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
