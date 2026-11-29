import {
  memo,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from "react";
import { useI18n } from "@/i18n/I18nProvider";
import { defaultCurrencyScale, localTodayIsoDate } from "@/i18n/format";
import type { StaticMessageId } from "@/i18n/keys";
import { createIdempotencyKey, type CaiShenClient } from "@/ipc/client";
import type {
  AccountKind,
  AccountRowDto,
  AccountSubtypeDto,
  CurrencyDto,
  LoyaltyProgramDto,
  LoyaltyProgramKind,
  PersonDto,
  PersonKind,
  PropertyKind,
  PropertyRowDto,
  VehicleRowDto,
} from "@/ipc/types";
import { OWNER_COLOR_SWATCHES } from "@/themes/themes";
import {
  parseOptionalInt,
  parseOptionalMoneyMinor,
  parseStrictPointsInteger,
} from "./formHelpers";
import { localizeKind } from "./StalenessBadge";
import { StatusBanner, type BannerMessage } from "./StatusBanner";
import { useScreenActions } from "./useScreenActions";

export type SetupWizardStepId =
  | "person"
  | "property"
  | "vehicles"
  | "loyalty"
  | "retirement"
  | "investments"
  | "checking"
  | "credit-cards";

interface WizardStepSpec {
  readonly id: SetupWizardStepId;
  readonly labelKey: StaticMessageId;
  readonly descriptionKey: StaticMessageId;
  readonly required: boolean;
}

export const SETUP_WIZARD_STEPS: readonly WizardStepSpec[] = [
  {
    id: "person",
    labelKey: "wizard-step-person",
    descriptionKey: "wizard-step-person-desc",
    required: true,
  },
  {
    id: "property",
    labelKey: "wizard-step-property",
    descriptionKey: "wizard-step-property-desc",
    required: false,
  },
  {
    id: "vehicles",
    labelKey: "wizard-step-vehicles",
    descriptionKey: "wizard-step-vehicles-desc",
    required: false,
  },
  {
    id: "loyalty",
    labelKey: "wizard-step-loyalty",
    descriptionKey: "wizard-step-loyalty-desc",
    required: false,
  },
  {
    id: "retirement",
    labelKey: "wizard-step-retirement",
    descriptionKey: "wizard-step-retirement-desc",
    required: false,
  },
  {
    id: "investments",
    labelKey: "wizard-step-investments",
    descriptionKey: "wizard-step-investments-desc",
    required: false,
  },
  {
    id: "checking",
    labelKey: "wizard-step-checking",
    descriptionKey: "wizard-step-checking-desc",
    required: false,
  },
  {
    id: "credit-cards",
    labelKey: "wizard-step-credit-cards",
    descriptionKey: "wizard-step-credit-cards-desc",
    required: false,
  },
] as const;

const PROPERTY_KINDS: readonly {
  readonly code: PropertyKind;
  readonly labelKey: StaticMessageId;
}[] = [
  { code: "primary_residence", labelKey: "prop-kind-primary-residence" },
  { code: "rental", labelKey: "prop-kind-rental" },
  { code: "land", labelKey: "prop-kind-land" },
  { code: "other", labelKey: "prop-kind-other" },
];

const LOYALTY_KINDS: readonly {
  readonly code: LoyaltyProgramKind;
  readonly labelKey: StaticMessageId;
}[] = [
  { code: "card_program", labelKey: "loy-kind-card-program" },
  { code: "airline", labelKey: "loy-kind-airline" },
  { code: "hotel", labelKey: "loy-kind-hotel" },
  { code: "other", labelKey: "loy-kind-other" },
];

const INVESTMENT_KINDS: readonly AccountKind[] = [
  "brokerage",
  "crypto_exchange",
  "crypto_wallet",
];

/** First palette swatch not already used, or a stable wrap once all are taken. */
export function pickNextUnusedOwnerColor(usedColors: Iterable<string>): string {
  const used = new Set<string>();
  let count = 0;
  for (const color of usedColors) {
    count += 1;
    used.add(color.trim().toLowerCase());
  }
  for (const swatch of OWNER_COLOR_SWATCHES) {
    if (!used.has(swatch.trim().toLowerCase())) {
      return swatch;
    }
  }
  return OWNER_COLOR_SWATCHES[count % OWNER_COLOR_SWATCHES.length] ?? "#2D7FF9";
}

export interface SetupWizardProps {
  client: CaiShenClient;
  people: PersonDto[];
  subtypes: AccountSubtypeDto[];
  currencies: CurrencyDto[];
  defaultCurrency: string;
  today: string;
  onEntityAdded: () => Promise<void>;
  onFinish: () => void;
  onLockedError: () => void;
}

export const SetupWizard = memo(function SetupWizard({
  client,
  people,
  subtypes,
  currencies,
  defaultCurrency,
  today,
  onEntityAdded,
  onFinish,
  onLockedError,
}: SetupWizardProps) {
  const { locale, t, formatMoney, sanitizeMoneyInput, formatError } = useI18n();
  const activePeople = useMemo(() => people.filter((p) => !p.archived), [people]);
  const [stepIndex, setStepIndex] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [banner, setBanner] = useState<BannerMessage | null>(null);
  const swatchRowRef = useRef<HTMLDivElement | null>(null);
  const createdColorsRef = useRef(new Map<number, string>());
  const stepHeadingRef = useRef<HTMLHeadingElement | null>(null);
  const prevStepIndexRef = useRef(0);

  const effectiveCurrency = defaultCurrency || "USD";
  const effectiveCurrencyScale = useMemo(
    () =>
      currencies.find((c) => c.code.trim().toUpperCase() === effectiveCurrency.toUpperCase())
        ?.scale ?? defaultCurrencyScale(effectiveCurrency),
    [currencies, effectiveCurrency],
  );
  const effectiveToday = today || localTodayIsoDate();
  const currencyDatalistId = useId();
  const currencySuggestions = useMemo(() => {
    const seen = new Set<string>();
    const codes: string[] = [];
    for (const raw of [effectiveCurrency, ...currencies.map((currency) => currency.code)]) {
      const code = raw.trim().toUpperCase();
      if (code.length === 0 || seen.has(code)) {
        continue;
      }
      seen.add(code);
      codes.push(code);
    }
    return codes;
  }, [currencies, effectiveCurrency]);
  const currencyFieldProps = {
    type: "text" as const,
    list: currencyDatalistId,
    autoCapitalize: "characters" as const,
    spellCheck: false,
  };

  const { handleError } = useScreenActions({
    client,
    onLockedError,
    onBanner: setBanner,
  });

  // Track items created during this wizard run so user sees instant feedback per step.
  const [addedProperties, setAddedProperties] = useState<PropertyRowDto[]>([]);
  const [addedVehicles, setAddedVehicles] = useState<VehicleRowDto[]>([]);
  const [addedLoyalty, setAddedLoyalty] = useState<LoyaltyProgramDto[]>([]);
  const [addedRetirement, setAddedRetirement] = useState<AccountRowDto[]>([]);
  const [addedInvestments, setAddedInvestments] = useState<AccountRowDto[]>([]);
  const [addedChecking, setAddedChecking] = useState<AccountRowDto[]>([]);
  const [addedCards, setAddedCards] = useState<AccountRowDto[]>([]);

  // Step 1: Person form
  const [legalName, setLegalName] = useState("");
  const [preferredName, setPreferredName] = useState("");
  const [personKind, setPersonKind] = useState<PersonKind>("adult");
  const [relationship, setRelationship] = useState("");
  const [personColor, setPersonColor] = useState<string>(
    pickNextUnusedOwnerColor(activePeople.map((person) => person.color)),
  );

  // Shared owner selector for Steps 2..8
  const [ownerId, setOwnerId] = useState<number>(activePeople[0]?.id ?? 0);

  useEffect(() => {
    if (activePeople.length > 0 && !activePeople.some((p) => p.id === ownerId)) {
      setOwnerId(activePeople[0]!.id);
    }
  }, [activePeople, ownerId]);

  // Step 2: Property form
  const [propNickname, setPropNickname] = useState("");
  const [propKind, setPropKind] = useState<PropertyKind>("primary_residence");
  const [propValueInput, setPropValueInput] = useState("");

  // Step 3: Vehicle form
  const [vehNickname, setVehNickname] = useState("");
  const [vehYear, setVehYear] = useState("");
  const [vehMake, setVehMake] = useState("");
  const [vehModel, setVehModel] = useState("");
  const [vehValueInput, setVehValueInput] = useState("");

  // Step 4: Loyalty program form
  const [loyName, setLoyName] = useState("");
  const [loyKind, setLoyKind] = useState<LoyaltyProgramKind>("card_program");
  const [loyUnit, setLoyUnit] = useState("");
  const [loyUnitDirty, setLoyUnitDirty] = useState(false);
  const loyUnitValue = loyUnitDirty ? loyUnit : t("loy-unit-default");
  const [loyBalanceInput, setLoyBalanceInput] = useState("");

  // Step 5: Retirement account form
  const [retName, setRetName] = useState("");
  const [retSubtype, setRetSubtype] = useState("");
  const [retCurrency, setRetCurrency] = useState(effectiveCurrency);
  const [retBalanceInput, setRetBalanceInput] = useState("");

  // Step 6: Investment account form
  const [invName, setInvName] = useState("");
  const [invKind, setInvKind] = useState<AccountKind>("brokerage");
  const [invCurrency, setInvCurrency] = useState(effectiveCurrency);
  const [invBalanceInput, setInvBalanceInput] = useState("");

  // Step 7: Checking account form
  const [chkName, setChkName] = useState("");
  const [chkCurrency, setChkCurrency] = useState(effectiveCurrency);
  const [chkBalanceInput, setChkBalanceInput] = useState("");

  // Step 8: Credit card form
  const [cardName, setCardName] = useState("");
  const [cardCurrency, setCardCurrency] = useState(effectiveCurrency);
  const [cardLimitInput, setCardLimitInput] = useState("");
  const [cardBalanceInput, setCardBalanceInput] = useState("");

  const retirementSubtypes = useMemo(
    () => subtypes.filter((s) => s.account_kind === "retirement"),
    [subtypes],
  );

  const currentStep = SETUP_WIZARD_STEPS[stepIndex]!;
  const isFirstStep = stepIndex === 0;
  const isLastStep = stepIndex === SETUP_WIZARD_STEPS.length - 1;
  const hasAtLeastOnePerson = activePeople.length > 0;

  const parseMoneyForCurrency = async (
    rawInput: string,
    currencyCode: string,
  ): Promise<string | null> => {
    const trimmed = rawInput.trim();
    if (!trimmed) {
      return null;
    }
    const normalizedCode = currencyCode.trim().toUpperCase() || effectiveCurrency;
    const matched = currencies.find((c) => c.code.trim().toUpperCase() === normalizedCode);
    if (matched) {
      return parseOptionalMoneyMinor(trimmed, matched.scale, locale);
    }
    try {
      return await client.parseMoneyInput(sanitizeMoneyInput(trimmed), normalizedCode);
    } catch {
      return parseOptionalMoneyMinor(trimmed, defaultCurrencyScale(normalizedCode), locale);
    }
  };

  const handleSwatchKeyDown = (index: number, e: KeyboardEvent<HTMLButtonElement>) => {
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
      setPersonColor(nextColor);
    }
    const buttons = swatchRowRef.current?.querySelectorAll<HTMLButtonElement>(".color-swatch-btn");
    buttons?.[nextIndex]?.focus();
  };

  const handleAddPerson = async (e: FormEvent) => {
    e.preventDefault();
    if (!legalName.trim() || !preferredName.trim() || submitting) {
      return;
    }
    setSubmitting(true);
    setBanner(null);
    try {
      const created = await client.createPerson({
        legal_name: legalName.trim(),
        preferred_name: preferredName.trim(),
        kind: personKind,
        color: personColor,
        relationship: relationship.trim() || null,
      });
      setLegalName("");
      setPreferredName("");
      setRelationship("");
      setOwnerId(created.id);
      createdColorsRef.current.set(created.id, created.color ?? personColor);
      const knownColors = new Map<number, string>();
      for (const person of activePeople) {
        knownColors.set(person.id, person.color);
      }
      for (const [id, color] of createdColorsRef.current) {
        if (!knownColors.has(id)) {
          knownColors.set(id, color);
        }
      }
      setPersonColor(pickNextUnusedOwnerColor(knownColors.values()));
      await onEntityAdded();
      setBanner({
        kind: "success",
        text: t("wizard-added-item", { name: created.preferred_name }),
      });
    } catch (err) {
      handleError(err);
    } finally {
      setSubmitting(false);
    }
  };

  const handleAddProperty = async (e: FormEvent) => {
    e.preventDefault();
    if (!propNickname.trim() || !ownerId || submitting) {
      return;
    }
    setSubmitting(true);
    setBanner(null);
    try {
      const valueMinor = await parseMoneyForCurrency(propValueInput, effectiveCurrency);
      const created = await client.createProperty({
        nickname: propNickname.trim(),
        kind: propKind,
        primary_owner_id: ownerId,
        additional_owner_ids: [],
        counts_toward_net_worth: true,
      });
      let finalRow = created;
      if (valueMinor !== null) {
        const valued = await client.savePropertyValue({
          property_id: created.id,
          expected_version: created.version,
          amount_minor: valueMinor,
          as_of: effectiveToday,
        });
        finalRow = valued.row;
      }
      setAddedProperties((prev) => [...prev, finalRow]);
      setPropNickname("");
      setPropValueInput("");
      await onEntityAdded();
      setBanner({ kind: "success", text: t("wizard-added-item", { name: finalRow.nickname }) });
    } catch (err) {
      handleError(err);
    } finally {
      setSubmitting(false);
    }
  };

  const handleAddVehicle = async (e: FormEvent) => {
    e.preventDefault();
    if (!vehNickname.trim() || !ownerId || submitting) {
      return;
    }
    const parsedYear = parseOptionalInt(vehYear, 1886, 2200);
    if (parsedYear === "INVALID") {
      setBanner({ kind: "error", text: formatError("invalid_constraint") });
      return;
    }
    setSubmitting(true);
    setBanner(null);
    try {
      const valueMinor = await parseMoneyForCurrency(vehValueInput, effectiveCurrency);
      const created = await client.createVehicle({
        nickname: vehNickname.trim(),
        year: parsedYear,
        make: vehMake.trim() || null,
        model: vehModel.trim() || null,
        owner_person_id: ownerId,
        counts_toward_net_worth: true,
      });
      let finalRow = created;
      if (valueMinor !== null) {
        const valued = await client.saveVehicleValue({
          vehicle_id: created.id,
          expected_version: created.version,
          amount_minor: valueMinor,
          as_of: effectiveToday,
        });
        finalRow = valued.row;
      }
      setAddedVehicles((prev) => [...prev, finalRow]);
      setVehNickname("");
      setVehYear("");
      setVehMake("");
      setVehModel("");
      setVehValueInput("");
      await onEntityAdded();
      setBanner({ kind: "success", text: t("wizard-added-item", { name: finalRow.nickname }) });
    } catch (err) {
      handleError(err);
    } finally {
      setSubmitting(false);
    }
  };

  const handleAddLoyalty = async (e: FormEvent) => {
    e.preventDefault();
    if (!loyName.trim() || !ownerId || submitting) {
      return;
    }
    const parsedPoints = parseStrictPointsInteger(loyBalanceInput);
    if (parsedPoints === "INVALID") {
      setBanner({ kind: "error", text: t("sheet-invalid-whole-number") });
      return;
    }
    setSubmitting(true);
    setBanner(null);
    try {
      const created = await client.createLoyaltyProgram({
        name: loyName.trim(),
        kind: loyKind,
        unit: loyUnitValue.trim() || t("loy-unit-default"),
        primary_owner_id: ownerId,
        additional_owner_ids: [],
        linked_account_ids: [],
      });
      let finalRow = created;
      if (parsedPoints !== null) {
        finalRow = await client.saveLoyaltyBalance({
          program_id: created.id,
          expected_version: created.version,
          balance: parsedPoints,
          as_of: effectiveToday,
        });
      }
      setAddedLoyalty((prev) => [...prev, finalRow]);
      setLoyName("");
      setLoyBalanceInput("");
      await onEntityAdded();
      setBanner({ kind: "success", text: t("wizard-added-item", { name: finalRow.name }) });
    } catch (err) {
      handleError(err);
    } finally {
      setSubmitting(false);
    }
  };

  const createAccountWithOptionalBalance = async (opts: {
    name: string;
    kind: AccountKind;
    bucket: "retirement" | "invested" | "cash" | "liability";
    subtype?: string | null;
    currency: string;
    balanceInput: string;
    creditLimitInput?: string;
  }): Promise<AccountRowDto> => {
    const currencyCode = opts.currency.trim().toUpperCase() || effectiveCurrency;
    const creditLimitMinor = opts.creditLimitInput
      ? await parseMoneyForCurrency(opts.creditLimitInput, currencyCode)
      : null;
    const balanceMinor = await parseMoneyForCurrency(opts.balanceInput, currencyCode);

    const created = await client.createAccount({
      name: opts.name.trim(),
      kind: opts.kind,
      subtype: opts.subtype?.trim() || null,
      primary_owner_id: ownerId,
      additional_owner_ids: [],
      currency: currencyCode,
      bucket: opts.bucket,
      credit_limit_minor: creditLimitMinor,
    });

    if (balanceMinor !== null) {
      const saved = await client.saveBalance({
        account_id: created.id,
        expected_version: created.version,
        idempotency_key: createIdempotencyKey(),
        edit: {
          kind: "set",
          amount_minor: balanceMinor,
          as_of: effectiveToday,
        },
      });
      return saved.row;
    }
    return created;
  };

  const handleAddRetirement = async (e: FormEvent) => {
    e.preventDefault();
    if (!retName.trim() || !ownerId || submitting) {
      return;
    }
    setSubmitting(true);
    setBanner(null);
    try {
      const row = await createAccountWithOptionalBalance({
        name: retName,
        kind: "retirement",
        bucket: "retirement",
        subtype: retSubtype || null,
        currency: retCurrency,
        balanceInput: retBalanceInput,
      });
      setAddedRetirement((prev) => [...prev, row]);
      setRetName("");
      setRetSubtype("");
      setRetBalanceInput("");
      await onEntityAdded();
      setBanner({ kind: "success", text: t("wizard-added-item", { name: row.name }) });
    } catch (err) {
      handleError(err);
    } finally {
      setSubmitting(false);
    }
  };

  const handleAddInvestment = async (e: FormEvent) => {
    e.preventDefault();
    if (!invName.trim() || !ownerId || submitting) {
      return;
    }
    setSubmitting(true);
    setBanner(null);
    try {
      const row = await createAccountWithOptionalBalance({
        name: invName,
        kind: invKind,
        bucket: "invested",
        currency: invCurrency,
        balanceInput: invBalanceInput,
      });
      setAddedInvestments((prev) => [...prev, row]);
      setInvName("");
      setInvBalanceInput("");
      await onEntityAdded();
      setBanner({ kind: "success", text: t("wizard-added-item", { name: row.name }) });
    } catch (err) {
      handleError(err);
    } finally {
      setSubmitting(false);
    }
  };

  const handleAddChecking = async (e: FormEvent) => {
    e.preventDefault();
    if (!chkName.trim() || !ownerId || submitting) {
      return;
    }
    setSubmitting(true);
    setBanner(null);
    try {
      const row = await createAccountWithOptionalBalance({
        name: chkName,
        kind: "checking",
        bucket: "cash",
        currency: chkCurrency,
        balanceInput: chkBalanceInput,
      });
      setAddedChecking((prev) => [...prev, row]);
      setChkName("");
      setChkBalanceInput("");
      await onEntityAdded();
      setBanner({ kind: "success", text: t("wizard-added-item", { name: row.name }) });
    } catch (err) {
      handleError(err);
    } finally {
      setSubmitting(false);
    }
  };

  const handleAddCreditCard = async (e: FormEvent) => {
    e.preventDefault();
    if (!cardName.trim() || !ownerId || submitting) {
      return;
    }
    setSubmitting(true);
    setBanner(null);
    try {
      const row = await createAccountWithOptionalBalance({
        name: cardName,
        kind: "credit_card",
        bucket: "liability",
        currency: cardCurrency,
        balanceInput: cardBalanceInput,
        creditLimitInput: cardLimitInput,
      });
      setAddedCards((prev) => [...prev, row]);
      setCardName("");
      setCardLimitInput("");
      setCardBalanceInput("");
      await onEntityAdded();
      setBanner({ kind: "success", text: t("wizard-added-item", { name: row.name }) });
    } catch (err) {
      handleError(err);
    } finally {
      setSubmitting(false);
    }
  };

  useEffect(() => {
    if (prevStepIndexRef.current !== stepIndex) {
      prevStepIndexRef.current = stepIndex;
      stepHeadingRef.current?.focus();
    }
  }, [stepIndex]);

  const goBack = () => {
    setBanner(null);
    setStepIndex((idx) => Math.max(0, idx - 1));
  };

  const jumpToStep = (targetIdx: number) => {
    if (submitting) {
      return;
    }
    if (targetIdx < 0 || targetIdx >= stepIndex) {
      return;
    }
    setBanner(null);
    setStepIndex(targetIdx);
  };

  const handleWizardKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (
      e.altKey &&
      !e.ctrlKey &&
      !e.metaKey &&
      !e.shiftKey &&
      e.key === "ArrowLeft" &&
      !isFirstStep &&
      !submitting
    ) {
      e.preventDefault();
      goBack();
    }
  };

  const goNext = () => {
    if (isFirstStep && !hasAtLeastOnePerson) {
      return;
    }
    setBanner(null);
    if (isLastStep) {
      onFinish();
    } else {
      setStepIndex((idx) => Math.min(SETUP_WIZARD_STEPS.length - 1, idx + 1));
    }
  };

  const skipStep = () => {
    if (isFirstStep) {
      return;
    }
    setBanner(null);
    if (isLastStep) {
      onFinish();
    } else {
      setStepIndex((idx) => Math.min(SETUP_WIZARD_STEPS.length - 1, idx + 1));
    }
  };

  const ownerSelectorField = (id: string) => (
    <div className="field">
      <label className="field-label" htmlFor={id}>
        {t("dialog-account-primary-owner")}
      </label>
      <select
        id={id}
        value={ownerId}
        onChange={(e) => setOwnerId(Number(e.target.value))}
      >
        {activePeople.map((p) => (
          <option key={p.id} value={p.id}>
            {p.preferred_name}
          </option>
        ))}
      </select>
    </div>
  );

  const progressPercent = Math.round(((stepIndex + 1) / SETUP_WIZARD_STEPS.length) * 100);

  return (
    <div
      className="wizard-page"
      data-testid="setup-wizard"
      onKeyDown={handleWizardKeyDown}
    >
      <datalist id={currencyDatalistId}>
        {currencySuggestions.map((code) => (
          <option key={code} value={code} />
        ))}
      </datalist>
      <div className="wizard-shell">
        <header className="wizard-header">
          <div>
            <h2 className="wizard-title">{t("wizard-title")}</h2>
            <p className="wizard-subtitle">{t("wizard-subtitle")}</p>
          </div>
          <span className="wizard-step-pill" data-testid="wizard-step-counter">
            {t("wizard-step-of", {
              current: stepIndex + 1,
              total: SETUP_WIZARD_STEPS.length,
            })}
          </span>
        </header>

        <div
          className="wizard-progress-bar"
          role="progressbar"
          aria-label={t("wizard-progress-aria")}
          aria-valuemin={1}
          aria-valuenow={stepIndex + 1}
          aria-valuemax={SETUP_WIZARD_STEPS.length}
          aria-valuetext={t("wizard-step-of", {
            current: stepIndex + 1,
            total: SETUP_WIZARD_STEPS.length,
          })}
          data-testid="wizard-progress-bar"
        >
          <div
            className="wizard-progress-bar-fill"
            style={{ width: `${progressPercent}%` }}
          />
        </div>

        <nav aria-label={t("wizard-step-nav-aria")}>
          <ol className="wizard-steps wizard-step-pills" aria-label={t("wizard-steps-label")}>
            {SETUP_WIZARD_STEPS.map((step, idx) => {
              const isCurrent = idx === stepIndex;
              const isDone = idx < stepIndex;
              const isUpcoming = idx > stepIndex;
              const stepLabel = t(step.labelKey);
              return (
                <li
                  key={step.id}
                  className="wizard-step-item-wrap"
                  data-testid={`wizard-step-indicator-${step.id}`}
                >
                  <button
                    type="button"
                    className={`wizard-step-item ${
                      isCurrent
                        ? "wizard-step-item--current wizard-step-pill--current"
                        : isDone
                          ? "wizard-step-item--done wizard-step-pill--done"
                          : "wizard-step-pill--upcoming"
                    }`}
                    aria-current={isCurrent ? "step" : undefined}
                    disabled={submitting || isUpcoming}
                    title={isDone ? t("wizard-step-jump-hint", { step: stepLabel }) : undefined}
                    data-testid={`wizard-step-pill-${idx}`}
                    onClick={() => {
                      if (isDone) {
                        jumpToStep(idx);
                      }
                    }}
                  >
                    <span className="wizard-step-num" aria-hidden="true">
                      {isDone ? "✓" : idx + 1}
                    </span>
                    <span className="wizard-step-label">{stepLabel}</span>
                  </button>
                </li>
              );
            })}
          </ol>
        </nav>

        <section
          className="panel wizard-card"
          data-testid={`wizard-panel-${currentStep.id}`}
        >
          <div className="wizard-card-head">
            <h3 ref={stepHeadingRef} tabIndex={-1} className="wizard-step-heading">
              {t(currentStep.labelKey)}
            </h3>
            <span className="badge">
              {currentStep.required ? t("wizard-badge-required") : t("wizard-badge-optional")}
            </span>
          </div>
          <p className="muted-text">{t(currentStep.descriptionKey)}</p>

          <StatusBanner banner={banner} testId="wizard-banner" />

          {currentStep.id === "person" && (
            <>
              <form
                className="form-grid"
                data-testid="wizard-person-form"
                onSubmit={(e) => void handleAddPerson(e)}
              >
                <div className="form-grid-2">
                  <div className="field">
                    <label className="field-label" htmlFor="wiz-person-legal">
                      {t("dialog-person-legal-name")}
                    </label>
                    <input
                      id="wiz-person-legal"
                      type="text"
                      required
                      value={legalName}
                      onChange={(e) => setLegalName(e.target.value)}
                    />
                  </div>
                  <div className="field">
                    <label className="field-label" htmlFor="wiz-person-preferred">
                      {t("dialog-person-preferred-name")}
                    </label>
                    <input
                      id="wiz-person-preferred"
                      type="text"
                      required
                      value={preferredName}
                      onChange={(e) => setPreferredName(e.target.value)}
                    />
                  </div>
                </div>

                <div className="form-grid-2">
                  <div className="field">
                    <label className="field-label" htmlFor="wiz-person-kind">
                      {t("dialog-person-kind")}
                    </label>
                    <select
                      id="wiz-person-kind"
                      value={personKind}
                      onChange={(e) => setPersonKind(e.target.value as PersonKind)}
                    >
                      <option value="adult">{t("person-kind-adult")}</option>
                      <option value="minor">{t("person-kind-minor")}</option>
                      <option value="entity">{t("person-kind-entity")}</option>
                    </select>
                  </div>
                  <div className="field">
                    <label className="field-label" htmlFor="wiz-person-rel">
                      {t("dialog-person-relationship")}
                    </label>
                    <input
                      id="wiz-person-rel"
                      type="text"
                      value={relationship}
                      onChange={(e) => setRelationship(e.target.value)}
                    />
                  </div>
                </div>

                <div className="field">
                  <span className="field-label">{t("dialog-person-color")}</span>
                  <div
                    ref={swatchRowRef}
                    className="color-swatch-row"
                    role="group"
                    aria-label={t("dialog-person-color")}
                  >
                    {OWNER_COLOR_SWATCHES.map((swatch, idx) => (
                      <button
                        key={swatch}
                        type="button"
                        className="color-swatch-btn"
                        aria-label={swatch}
                        aria-pressed={personColor === swatch}
                        style={{ background: swatch }}
                        onClick={() => setPersonColor(swatch)}
                        onKeyDown={(e) => handleSwatchKeyDown(idx, e)}
                      />
                    ))}
                  </div>
                </div>

                <div className="form-actions">
                  <button
                    type="submit"
                    className="btn-primary"
                    disabled={submitting || !legalName.trim() || !preferredName.trim()}
                    data-testid="wizard-add-person-btn"
                  >
                    {t("nav-add-person")}
                  </button>
                </div>
              </form>

              {activePeople.length === 0 ? (
                <p className="field-hint" data-testid="wizard-person-required-hint">
                  {t("wizard-person-required-hint")}
                </p>
              ) : (
                <div className="wizard-added-list" data-testid="wizard-people-list">
                  <div className="field-label">{t("wizard-added-heading")}</div>
                  <ul>
                    {activePeople.map((p) => (
                      <li key={p.id}>
                        <span className="owner-dot" style={{ background: p.color }} />
                        <span>
                          {p.preferred_name} ({p.legal_name})
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </>
          )}

          {currentStep.id === "property" && (
            <>
              <form
                className="form-grid"
                data-testid="wizard-property-form"
                onSubmit={(e) => void handleAddProperty(e)}
              >
                <div className="form-grid-2">
                  <div className="field">
                    <label className="field-label" htmlFor="wiz-prop-name">
                      {t("wizard-field-property-name")}
                    </label>
                    <input
                      id="wiz-prop-name"
                      type="text"
                      required
                      value={propNickname}
                      onChange={(e) => setPropNickname(e.target.value)}
                    />
                  </div>
                  <div className="field">
                    <label className="field-label" htmlFor="wiz-prop-kind">
                      {t("col-kind")}
                    </label>
                    <select
                      id="wiz-prop-kind"
                      value={propKind}
                      onChange={(e) => setPropKind(e.target.value as PropertyKind)}
                    >
                      {PROPERTY_KINDS.map((pk) => (
                        <option key={pk.code} value={pk.code}>
                          {t(pk.labelKey)}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
                <div className="form-grid-2">
                  {ownerSelectorField("wiz-prop-owner")}
                  <div className="field">
                    <label className="field-label" htmlFor="wiz-prop-value">
                      {t("wizard-field-estimated-value")}
                    </label>
                    <input
                      id="wiz-prop-value"
                      type="text"
                      inputMode="decimal"
                      className="mono-num"
                      value={propValueInput}
                      onChange={(e) => setPropValueInput(e.target.value)}
                    />
                  </div>
                </div>
                <div className="form-actions">
                  <button
                    type="submit"
                    className="btn-primary"
                    disabled={submitting || !propNickname.trim()}
                    data-testid="wizard-add-property-btn"
                  >
                    {t("wizard-add-property")}
                  </button>
                </div>
              </form>

              {addedProperties.length > 0 && (
                <div className="wizard-added-list" data-testid="wizard-properties-list">
                  <div className="field-label">{t("wizard-added-heading")}</div>
                  <ul>
                    {addedProperties.map((prop) => (
                      <li key={prop.id}>
                        <span>{prop.nickname}</span>
                        {prop.value_minor && (
                          <span className="mono-num">
                            {formatMoney(
                              prop.value_minor,
                              effectiveCurrency,
                              effectiveCurrencyScale,
                            )}
                          </span>
                        )}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </>
          )}

          {currentStep.id === "vehicles" && (
            <>
              <form
                className="form-grid"
                data-testid="wizard-vehicle-form"
                onSubmit={(e) => void handleAddVehicle(e)}
              >
                <div className="form-grid-2">
                  <div className="field">
                    <label className="field-label" htmlFor="wiz-veh-name">
                      {t("wizard-field-vehicle-name")}
                    </label>
                    <input
                      id="wiz-veh-name"
                      type="text"
                      required
                      value={vehNickname}
                      onChange={(e) => setVehNickname(e.target.value)}
                    />
                  </div>
                  {ownerSelectorField("wiz-veh-owner")}
                </div>
                <div className="form-grid-2">
                  <div className="field">
                    <label className="field-label" htmlFor="wiz-veh-year">
                      {t("wizard-field-vehicle-year")}
                    </label>
                    <input
                      id="wiz-veh-year"
                      type="number"
                      inputMode="numeric"
                      min={1900}
                      max={2100}
                      value={vehYear}
                      onChange={(e) => setVehYear(e.target.value)}
                    />
                  </div>
                  <div className="field">
                    <label className="field-label" htmlFor="wiz-veh-make">
                      {t("field-make")}
                    </label>
                    <input
                      id="wiz-veh-make"
                      type="text"
                      value={vehMake}
                      onChange={(e) => setVehMake(e.target.value)}
                    />
                  </div>
                </div>
                <div className="form-grid-2">
                  <div className="field">
                    <label className="field-label" htmlFor="wiz-veh-model">
                      {t("field-model")}
                    </label>
                    <input
                      id="wiz-veh-model"
                      type="text"
                      value={vehModel}
                      onChange={(e) => setVehModel(e.target.value)}
                    />
                  </div>
                  <div className="field">
                    <label className="field-label" htmlFor="wiz-veh-value">
                      {t("wizard-field-estimated-value")}
                    </label>
                    <input
                      id="wiz-veh-value"
                      type="text"
                      inputMode="decimal"
                      className="mono-num"
                      value={vehValueInput}
                      onChange={(e) => setVehValueInput(e.target.value)}
                    />
                  </div>
                </div>
                <div className="form-actions">
                  <button
                    type="submit"
                    className="btn-primary"
                    disabled={submitting || !vehNickname.trim()}
                    data-testid="wizard-add-vehicle-btn"
                  >
                    {t("wizard-add-vehicle")}
                  </button>
                </div>
              </form>

              {addedVehicles.length > 0 && (
                <div className="wizard-added-list" data-testid="wizard-vehicles-list">
                  <div className="field-label">{t("wizard-added-heading")}</div>
                  <ul>
                    {addedVehicles.map((v) => (
                      <li key={v.id}>
                        <span>{v.nickname}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </>
          )}

          {currentStep.id === "loyalty" && (
            <>
              <form
                className="form-grid"
                data-testid="wizard-loyalty-form"
                onSubmit={(e) => void handleAddLoyalty(e)}
              >
                <div className="form-grid-2">
                  <div className="field">
                    <label className="field-label" htmlFor="wiz-loy-name">
                      {t("field-program-name")}
                    </label>
                    <input
                      id="wiz-loy-name"
                      type="text"
                      required
                      value={loyName}
                      onChange={(e) => setLoyName(e.target.value)}
                    />
                  </div>
                  <div className="field">
                    <label className="field-label" htmlFor="wiz-loy-kind">
                      {t("col-kind")}
                    </label>
                    <select
                      id="wiz-loy-kind"
                      value={loyKind}
                      onChange={(e) => setLoyKind(e.target.value as LoyaltyProgramKind)}
                    >
                      {LOYALTY_KINDS.map((lk) => (
                        <option key={lk.code} value={lk.code}>
                          {t(lk.labelKey)}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
                <div className="form-grid-2">
                  <div className="field">
                    <label className="field-label" htmlFor="wiz-loy-unit">
                      {t("field-unit")}
                    </label>
                    <input
                      id="wiz-loy-unit"
                      type="text"
                      value={loyUnitValue}
                      onChange={(e) => {
                        setLoyUnitDirty(true);
                        setLoyUnit(e.target.value);
                      }}
                    />
                  </div>
                  {ownerSelectorField("wiz-loy-owner")}
                </div>
                <div className="field">
                  <label className="field-label" htmlFor="wiz-loy-balance">
                    {t("wizard-field-starting-points")}
                  </label>
                  <input
                    id="wiz-loy-balance"
                    type="text"
                    inputMode="numeric"
                    className="mono-num"
                    value={loyBalanceInput}
                    onChange={(e) => setLoyBalanceInput(e.target.value)}
                  />
                </div>
                <div className="form-actions">
                  <button
                    type="submit"
                    className="btn-primary"
                    disabled={submitting || !loyName.trim()}
                    data-testid="wizard-add-loyalty-btn"
                  >
                    {t("wizard-add-loyalty")}
                  </button>
                </div>
              </form>

              {addedLoyalty.length > 0 && (
                <div className="wizard-added-list" data-testid="wizard-loyalty-list">
                  <div className="field-label">{t("wizard-added-heading")}</div>
                  <ul>
                    {addedLoyalty.map((prog) => (
                      <li key={prog.id}>
                        <span>{prog.name}</span>
                        {prog.balance && (
                          <span className="mono-num">
                            {prog.balance} {prog.unit}
                          </span>
                        )}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </>
          )}

          {currentStep.id === "retirement" && (
            <>
              <form
                className="form-grid"
                data-testid="wizard-retirement-form"
                onSubmit={(e) => void handleAddRetirement(e)}
              >
                <div className="form-grid-2">
                  <div className="field">
                    <label className="field-label" htmlFor="wiz-ret-name">
                      {t("dialog-account-name")}
                    </label>
                    <input
                      id="wiz-ret-name"
                      type="text"
                      required
                      value={retName}
                      onChange={(e) => setRetName(e.target.value)}
                    />
                  </div>
                  <div className="field">
                    <label className="field-label" htmlFor="wiz-ret-subtype">
                      {t("dialog-account-subtype")}
                    </label>
                    <select
                      id="wiz-ret-subtype"
                      value={retSubtype}
                      onChange={(e) => setRetSubtype(e.target.value)}
                    >
                      <option value="">{t("ret-custodian-none")}</option>
                      {retirementSubtypes.map((st) => (
                        <option key={st.id} value={st.code}>
                          {st.label}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
                <div className="form-grid-2">
                  {ownerSelectorField("wiz-ret-owner")}
                  <div className="field">
                    <label className="field-label" htmlFor="wiz-ret-currency">
                      {t("dialog-account-currency")}
                    </label>
                    <input
                      id="wiz-ret-currency"
                      {...currencyFieldProps}
                      value={retCurrency}
                      onChange={(e) => setRetCurrency(e.target.value)}
                    />
                  </div>
                </div>
                <div className="field">
                  <label className="field-label" htmlFor="wiz-ret-balance">
                    {t("wizard-field-starting-balance")}
                  </label>
                  <input
                    id="wiz-ret-balance"
                    type="text"
                    inputMode="decimal"
                    className="mono-num"
                    value={retBalanceInput}
                    onChange={(e) => setRetBalanceInput(e.target.value)}
                  />
                </div>
                <div className="form-actions">
                  <button
                    type="submit"
                    className="btn-primary"
                    disabled={submitting || !retName.trim()}
                    data-testid="wizard-add-retirement-btn"
                  >
                    {t("wizard-add-retirement")}
                  </button>
                </div>
              </form>

              {addedRetirement.length > 0 && (
                <div className="wizard-added-list" data-testid="wizard-retirement-list">
                  <div className="field-label">{t("wizard-added-heading")}</div>
                  <ul>
                    {addedRetirement.map((acc) => (
                      <li key={acc.id}>
                        <span>{acc.name}</span>
                        {acc.balance_minor && (
                          <span className="mono-num">
                            {formatMoney(acc.balance_minor, acc.currency, acc.currency_scale)}
                          </span>
                        )}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </>
          )}

          {currentStep.id === "investments" && (
            <>
              <form
                className="form-grid"
                data-testid="wizard-investments-form"
                onSubmit={(e) => void handleAddInvestment(e)}
              >
                <div className="form-grid-2">
                  <div className="field">
                    <label className="field-label" htmlFor="wiz-inv-name">
                      {t("dialog-account-name")}
                    </label>
                    <input
                      id="wiz-inv-name"
                      type="text"
                      required
                      value={invName}
                      onChange={(e) => setInvName(e.target.value)}
                    />
                  </div>
                  <div className="field">
                    <label className="field-label" htmlFor="wiz-inv-kind">
                      {t("dialog-account-kind")}
                    </label>
                    <select
                      id="wiz-inv-kind"
                      value={invKind}
                      onChange={(e) => setInvKind(e.target.value as AccountKind)}
                    >
                      {INVESTMENT_KINDS.map((k) => (
                        <option key={k} value={k}>
                          {localizeKind(k, t)}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
                <div className="form-grid-2">
                  {ownerSelectorField("wiz-inv-owner")}
                  <div className="field">
                    <label className="field-label" htmlFor="wiz-inv-currency">
                      {t("dialog-account-currency")}
                    </label>
                    <input
                      id="wiz-inv-currency"
                      {...currencyFieldProps}
                      value={invCurrency}
                      onChange={(e) => setInvCurrency(e.target.value)}
                    />
                  </div>
                </div>
                <div className="field">
                  <label className="field-label" htmlFor="wiz-inv-balance">
                    {t("wizard-field-starting-balance")}
                  </label>
                  <input
                    id="wiz-inv-balance"
                    type="text"
                    inputMode="decimal"
                    className="mono-num"
                    value={invBalanceInput}
                    onChange={(e) => setInvBalanceInput(e.target.value)}
                  />
                </div>
                <div className="form-actions">
                  <button
                    type="submit"
                    className="btn-primary"
                    disabled={submitting || !invName.trim()}
                    data-testid="wizard-add-investment-btn"
                  >
                    {t("wizard-add-investment")}
                  </button>
                </div>
              </form>

              {addedInvestments.length > 0 && (
                <div className="wizard-added-list" data-testid="wizard-investments-list">
                  <div className="field-label">{t("wizard-added-heading")}</div>
                  <ul>
                    {addedInvestments.map((acc) => (
                      <li key={acc.id}>
                        <span>{acc.name}</span>
                        {acc.balance_minor && (
                          <span className="mono-num">
                            {formatMoney(acc.balance_minor, acc.currency, acc.currency_scale)}
                          </span>
                        )}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </>
          )}

          {currentStep.id === "checking" && (
            <>
              <form
                className="form-grid"
                data-testid="wizard-checking-form"
                onSubmit={(e) => void handleAddChecking(e)}
              >
                <div className="form-grid-2">
                  <div className="field">
                    <label className="field-label" htmlFor="wiz-chk-name">
                      {t("dialog-account-name")}
                    </label>
                    <input
                      id="wiz-chk-name"
                      type="text"
                      required
                      value={chkName}
                      onChange={(e) => setChkName(e.target.value)}
                    />
                  </div>
                  {ownerSelectorField("wiz-chk-owner")}
                </div>
                <div className="form-grid-2">
                  <div className="field">
                    <label className="field-label" htmlFor="wiz-chk-currency">
                      {t("dialog-account-currency")}
                    </label>
                    <input
                      id="wiz-chk-currency"
                      {...currencyFieldProps}
                      value={chkCurrency}
                      onChange={(e) => setChkCurrency(e.target.value)}
                    />
                  </div>
                  <div className="field">
                    <label className="field-label" htmlFor="wiz-chk-balance">
                      {t("wizard-field-starting-balance")}
                    </label>
                    <input
                      id="wiz-chk-balance"
                      type="text"
                      inputMode="decimal"
                      className="mono-num"
                      value={chkBalanceInput}
                      onChange={(e) => setChkBalanceInput(e.target.value)}
                    />
                  </div>
                </div>
                <div className="form-actions">
                  <button
                    type="submit"
                    className="btn-primary"
                    disabled={submitting || !chkName.trim()}
                    data-testid="wizard-add-checking-btn"
                  >
                    {t("wizard-add-checking")}
                  </button>
                </div>
              </form>

              {addedChecking.length > 0 && (
                <div className="wizard-added-list" data-testid="wizard-checking-list">
                  <div className="field-label">{t("wizard-added-heading")}</div>
                  <ul>
                    {addedChecking.map((acc) => (
                      <li key={acc.id}>
                        <span>{acc.name}</span>
                        {acc.balance_minor && (
                          <span className="mono-num">
                            {formatMoney(acc.balance_minor, acc.currency, acc.currency_scale)}
                          </span>
                        )}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </>
          )}

          {currentStep.id === "credit-cards" && (
            <>
              <form
                className="form-grid"
                data-testid="wizard-cards-form"
                onSubmit={(e) => void handleAddCreditCard(e)}
              >
                <div className="form-grid-2">
                  <div className="field">
                    <label className="field-label" htmlFor="wiz-card-name">
                      {t("dialog-account-name")}
                    </label>
                    <input
                      id="wiz-card-name"
                      type="text"
                      required
                      value={cardName}
                      onChange={(e) => setCardName(e.target.value)}
                    />
                  </div>
                  {ownerSelectorField("wiz-card-owner")}
                </div>
                <div className="form-grid-2">
                  <div className="field">
                    <label className="field-label" htmlFor="wiz-card-currency">
                      {t("dialog-account-currency")}
                    </label>
                    <input
                      id="wiz-card-currency"
                      {...currencyFieldProps}
                      value={cardCurrency}
                      onChange={(e) => setCardCurrency(e.target.value)}
                    />
                  </div>
                  <div className="field">
                    <label className="field-label" htmlFor="wiz-card-limit">
                      {t("dialog-account-credit-limit")}
                    </label>
                    <input
                      id="wiz-card-limit"
                      type="text"
                      inputMode="decimal"
                      className="mono-num"
                      value={cardLimitInput}
                      onChange={(e) => setCardLimitInput(e.target.value)}
                    />
                  </div>
                </div>
                <div className="field">
                  <label className="field-label" htmlFor="wiz-card-balance">
                    {t("wizard-field-starting-balance")}
                  </label>
                  <input
                    id="wiz-card-balance"
                    type="text"
                    inputMode="decimal"
                    className="mono-num"
                    value={cardBalanceInput}
                    onChange={(e) => setCardBalanceInput(e.target.value)}
                  />
                </div>
                <div className="form-actions">
                  <button
                    type="submit"
                    className="btn-primary"
                    disabled={submitting || !cardName.trim()}
                    data-testid="wizard-add-card-btn"
                  >
                    {t("wizard-add-card")}
                  </button>
                </div>
              </form>

              {addedCards.length > 0 && (
                <div className="wizard-added-list" data-testid="wizard-cards-list">
                  <div className="field-label">{t("wizard-added-heading")}</div>
                  <ul>
                    {addedCards.map((acc) => (
                      <li key={acc.id}>
                        <span>{acc.name}</span>
                        {acc.balance_minor && (
                          <span className="mono-num">
                            {formatMoney(acc.balance_minor, acc.currency, acc.currency_scale)}
                          </span>
                        )}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </>
          )}
        </section>

        <footer className="wizard-footer">
          <div className="wizard-footer-left">
            {!isFirstStep && (
              <button
                type="button"
                className="btn-subtle"
                disabled={submitting}
                data-testid="wizard-back-btn"
                onClick={goBack}
              >
                {t("wizard-back")}
              </button>
            )}
          </div>
          <div className="wizard-footer-right">
            {!isFirstStep && (
              <>
                <button
                  type="button"
                  className="btn-subtle"
                  disabled={submitting}
                  data-testid="wizard-skip-step-btn"
                  onClick={skipStep}
                >
                  {t("wizard-skip-step")}
                </button>
                <button
                  type="button"
                  className="btn-subtle"
                  disabled={submitting}
                  data-testid="wizard-skip-all-btn"
                  onClick={onFinish}
                >
                  {t("wizard-skip-remaining")}
                </button>
              </>
            )}
            <button
              type="button"
              className="btn-primary"
              disabled={submitting || (isFirstStep && !hasAtLeastOnePerson)}
              data-testid={isLastStep ? "wizard-finish-btn" : "wizard-next-btn"}
              onClick={goNext}
            >
              {isLastStep ? t("wizard-finish") : t("wizard-next")}
            </button>
          </div>
        </footer>
      </div>
    </div>
  );
});
