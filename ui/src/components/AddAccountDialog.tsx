import {
  memo,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from "react";
import type { ActiveScreen } from "@/hooks/appDefaults";
import { useI18n } from "@/i18n/I18nProvider";
import type { CaiShenClient } from "@/ipc/client";
import type {
  AccountKind,
  AccountRowDto,
  AccountSubtypeDto,
  BucketCode,
  CurrencyDto,
  PersonDto,
} from "@/ipc/types";
import { localizeBucket, localizeKind } from "./StalenessBadge";
import { StatusBanner } from "./StatusBanner";
import { AdditionalOwnersPicker } from "./AdditionalOwnersPicker";
import { parseOptionalInt, parseOptionalMoneyMinor } from "./formHelpers";
import { useDialogA11y } from "./useDialogA11y";
import { useScreenActions } from "./useScreenActions";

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

export function defaultAccountKindForScreen(screen: ActiveScreen): AccountKind {
  switch (screen) {
    case "credit-cards":
      return "credit_card";
    case "bank-accounts":
      return "checking";
    case "investments":
      return "brokerage";
    case "retirement":
      return "retirement";
    case "education":
      return "education";
    case "assets-property":
      return "loan";
    case "benefits":
      return "checking";
    default:
      return "checking";
  }
}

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

function resolveDefaultOwnerId(
  activePeople: readonly PersonDto[],
  defaultPersonId?: number | null,
): number {
  if (defaultPersonId != null && activePeople.some((p) => p.id === defaultPersonId)) {
    return defaultPersonId;
  }
  return activePeople[0]?.id ?? 0;
}

export interface AddAccountDialogProps {
  open: boolean;
  client: CaiShenClient;
  people: PersonDto[];
  currencies?: CurrencyDto[];
  subtypes?: AccountSubtypeDto[];
  defaultCurrency: string;
  defaultKind?: AccountKind;
  defaultPersonId?: number | null;
  /** Optional until App.tsx passes the book lock generation. */
  lockEpoch?: number;
  /** Routes a zero-owner book to the Add person flow. */
  onRequestAddPerson?: () => void;
  onClose: () => void;
  onCreated: (row: AccountRowDto) => void;
  onLockedError: () => void;
}

export const AddAccountDialog = memo(function AddAccountDialog({
  open,
  client,
  people,
  currencies = [],
  subtypes = [],
  defaultCurrency,
  defaultKind,
  defaultPersonId = null,
  lockEpoch = 0,
  onRequestAddPerson,
  onClose,
  onCreated,
  onLockedError,
}: AddAccountDialogProps) {
  const { locale, t, sanitizeMoneyInput, formatError } = useI18n();
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const nameInputRef = useRef<HTMLInputElement | null>(null);
  const mountedRef = useRef(true);
  const openRef = useRef(open);
  const lockEpochRef = useRef(lockEpoch);
  const submitGenRef = useRef(0);
  const activePeople = useMemo(() => people.filter((p) => !p.archived), [people]);
  const resolvedDefaultKind: AccountKind = defaultKind ?? "checking";

  useDialogA11y({ open, containerRef: dialogRef, onClose });

  const [name, setName] = useState("");
  const [kind, setKind] = useState<AccountKind>(resolvedDefaultKind);
  const [subtype, setSubtype] = useState("");
  const [bucket, setBucket] = useState<BucketCode>(() => defaultBucketForKind(resolvedDefaultKind));
  const [primaryOwnerId, setPrimaryOwnerId] = useState<number>(() =>
    resolveDefaultOwnerId(activePeople, defaultPersonId),
  );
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
  const { handleError } = useScreenActions({
    client,
    onLockedError,
    onErrorText: setErrorText,
  });

  useLayoutEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      submitGenRef.current += 1;
    };
  }, []);

  useLayoutEffect(() => {
    openRef.current = open;
    lockEpochRef.current = lockEpoch;
    submitGenRef.current += 1;
    setSubmitting(false);
  }, [open, lockEpoch]);

  useEffect(() => {
    setName("");
    setKind(resolvedDefaultKind);
    setSubtype("");
    setBucket(defaultBucketForKind(resolvedDefaultKind));
    setPrimaryOwnerId(resolveDefaultOwnerId(activePeople, defaultPersonId));
    setAdditionalOwnerIds([]);
    setCurrency(defaultCurrency || "USD");
    setCreditLimitInput("");
    setAnnualFeeInput("");
    setDueDay("");
    setCloseDay("");
    setLast4("");
    setLoginUrl("");
    setLoginUsername("");
    setNotes("");
    setSecretNote("");
    setBusiness(false);
    setBusinessTouched(false);
    setErrorText(null);
  }, [open, defaultCurrency, resolvedDefaultKind, defaultPersonId]);

  useLayoutEffect(() => {
    if (open && activePeople.length > 0) {
      nameInputRef.current?.focus();
    }
  }, [open, activePeople.length]);

  useEffect(() => {
    if (open && activePeople.length > 0 && !activePeople.some((p) => p.id === primaryOwnerId)) {
      setPrimaryOwnerId(resolveDefaultOwnerId(activePeople, defaultPersonId));
    }
  }, [open, activePeople, primaryOwnerId, defaultPersonId]);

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

  const submitAccount = async () => {
    if (submitting || !name.trim() || !primaryOwnerId) {
      return;
    }
    const parsedDueDay = parseOptionalInt(dueDay, 1, 31);
    const parsedCloseDay = parseOptionalInt(closeDay, 1, 31);
    if (parsedDueDay === "INVALID" || parsedCloseDay === "INVALID") {
      setErrorText(formatError("invalid_constraint"));
      return;
    }
    const runEpoch = lockEpochRef.current;
    const runGen = submitGenRef.current;
    const isStale = () =>
      !mountedRef.current ||
      !openRef.current ||
      lockEpochRef.current !== runEpoch ||
      submitGenRef.current !== runGen;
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
        creditLimitMinor = parseOptionalMoneyMinor(creditLimitInput, matchedCurrency.scale, locale);
        annualFeeMinor = parseOptionalMoneyMinor(annualFeeInput, matchedCurrency.scale, locale);
      } else {
        [creditLimitMinor, annualFeeMinor] = await Promise.all([
          creditLimitInput.trim()
            ? client.parseMoneyInput(sanitizeMoneyInput(creditLimitInput), currencyCode)
            : Promise.resolve(null),
          annualFeeInput.trim()
            ? client.parseMoneyInput(sanitizeMoneyInput(annualFeeInput), currencyCode)
            : Promise.resolve(null),
        ]);
        if (isStale()) {
          return;
        }
      }

      if (isStale()) {
        return;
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
        due_day: parsedDueDay,
        statement_close_day: parsedCloseDay,
        login_url: loginUrl.trim() || null,
        login_username: loginUsername.trim() || null,
        notes: notes.trim() || null,
        secret_note: secretNote.trim() || null,
        last4: last4.trim() || null,
        business,
      });

      if (isStale()) {
        return;
      }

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
      if (isStale()) {
        return;
      }
      handleError(err);
    } finally {
      if (
        mountedRef.current &&
        lockEpochRef.current === runEpoch &&
        submitGenRef.current === runGen
      ) {
        setSubmitting(false);
      }
    }
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    void submitAccount();
  };

  const initialKind = resolvedDefaultKind;
  const initialBucket = defaultBucketForKind(resolvedDefaultKind);
  const initialCurrency = defaultCurrency || "USD";
  const isDirty =
    name !== "" ||
    subtype !== "" ||
    creditLimitInput !== "" ||
    annualFeeInput !== "" ||
    dueDay !== "" ||
    closeDay !== "" ||
    last4 !== "" ||
    loginUrl !== "" ||
    loginUsername !== "" ||
    notes !== "" ||
    secretNote !== "" ||
    additionalOwnerIds.length > 0 ||
    kind !== initialKind ||
    bucket !== initialBucket ||
    currency !== initialCurrency ||
    businessTouched;

  return (
    <div
      ref={dialogRef}
      tabIndex={-1}
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="add-account-title"
      onClick={(e) => {
        if (e.target === e.currentTarget && !isDirty && !submitting) {
          onClose();
        }
      }}
    >
      <div className="modal-card">
        <div className="modal-header">
          <h2 id="add-account-title">{t("dialog-account-title")}</h2>
          <button type="button" className="btn-sm btn-subtle" disabled={submitting} onClick={onClose}>
            {t("settings-close")}
          </button>
        </div>

        <StatusBanner
          banner={errorText ? { kind: "error", text: errorText } : null}
          onDismiss={() => setErrorText(null)}
        />

        {activePeople.length === 0 ? (
          <>
            <StatusBanner banner={{ kind: "warning", text: t("dialog-account-need-person") }} role="note" />
            {onRequestAddPerson ? (
              <div className="modal-footer">
                <button
                  type="button"
                  className="btn-primary"
                  data-testid="add-account-need-person-btn"
                  data-autofocus="true"
                  onClick={() => onRequestAddPerson()}
                >
                  {t("nav-add-person")}
                </button>
              </div>
            ) : null}
          </>
        ) : (
          <form
            className="form-grid"
            aria-busy={submitting || undefined}
            onSubmit={handleSubmit}
          >
            <div className="field">
              <label className="field-label" htmlFor="acct-name">
                {t("dialog-account-name")}
              </label>
              <input
                ref={nameInputRef}
                id="acct-name"
                type="text"
                data-autofocus="true"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </div>

            <div className="form-grid-2">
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

            <div className="form-grid-2">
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

            <AdditionalOwnersPicker
              label={t("dialog-account-additional-owners")}
              people={activePeople}
              primaryOwnerId={primaryOwnerId}
              selectedIds={additionalOwnerIds}
              disabled={submitting}
              onToggle={toggleAdditionalOwner}
            />

            {kind === "credit_card" && (
              <div className="form-grid-2">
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

            <div className="form-grid-2">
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
                data-password-input="true"
                autoComplete="off"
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
});
