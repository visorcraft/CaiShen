import { memo, useEffect, useMemo, useRef, useState, type CSSProperties, type FormEvent } from "react";
import { useI18n } from "@/i18n/I18nProvider";
import {
  defaultCurrencyScale,
  minorUnitsToEditableString,
} from "@/i18n/format";
import type { StaticMessageId } from "@/i18n/keys";
import {
  createIdempotencyKey,
  type CaiShenClient,
} from "@/ipc/client";
import type {
  AccountRowDto,
  LoanRowDto,
  LoansViewDto,
  PersonDto,
  PolicyRowDto,
  PropertiesViewDto,
  PropertyKind,
  PropertyRowDto,
} from "@/ipc/types";
import { AdditionalOwnersPicker } from "./AdditionalOwnersPicker";
import { EmptyState } from "./EmptyState";
import { FooterAndSnapshot, SnapshotSummaryBar } from "./FooterAndSnapshot";
import { computeFilteredFooter } from "./RegisterGrid";
import { ScreenHeader } from "./ScreenHeader";
import { StalenessBadge, localizeBucket } from "./StalenessBadge";
import { StatusBanner } from "./StatusBanner";
import {
  ClosedBadge,
  StatusFilterBar,
  isClosedOnDate,
  matchesStatusFilter,
  type AccountStatusFilter,
} from "./StatusFilterBar";
import { TabBar } from "./TabBar";
import {
  STANDARD_CADENCES,
  bpsToEditablePercent,
  ownerAccentColor,
  parseOptionalMoneyMinor,
  parsePercentToBps,
} from "./formHelpers";
import { useScreenActions } from "./useScreenActions";

const CADENCES = STANDARD_CADENCES;

const PROPERTY_KINDS: readonly {
  readonly code: PropertyKind;
  readonly labelKey: StaticMessageId;
}[] = [
  { code: "primary_residence", labelKey: "prop-kind-primary-residence" },
  { code: "rental", labelKey: "prop-kind-rental" },
  { code: "land", labelKey: "prop-kind-land" },
  { code: "other", labelKey: "prop-kind-other" },
];

const LOAN_SUBTYPE_LABELS: Record<string, StaticMessageId> = {
  mortgage: "lp-loan-subtype-mortgage",
  auto: "lp-loan-subtype-auto",
  student: "lp-loan-subtype-student",
  personal: "lp-loan-subtype-personal",
  other: "lp-loan-subtype-other",
};

const formatBpsRate = bpsToEditablePercent;
const parseRatePercentToBps = (raw: string): number | null => parsePercentToBps(raw, 100000);

interface LoanDetailDraft {
  rate_pct: string;
  payment_amount: string;
  payment_cadence: string;
  next_due_on: string;
  original_amount: string;
  payoff_payment_amount: string;
  payoff_cadence: string;
  payoff_target_date: string;
  linked_property_id: string;
}

export interface LoansPropertyScreenProps {
  client: CaiShenClient;
  loansView: LoansViewDto;
  propertiesView: PropertiesViewDto;
  people: PersonDto[];
  policies?: PolicyRowDto[];
  loansStatusFilter?: AccountStatusFilter;
  onLoansStatusFilterChange?: (next: AccountStatusFilter) => void;
  propertiesStatusFilter?: AccountStatusFilter;
  onPropertiesStatusFilterChange?: (next: AccountStatusFilter) => void;
  today: string;
  reportingCurrency: string;
  reportingScale: number;
  onDataUpdated: () => Promise<void>;
  onLockedError: () => void;
  onSelectRow: (row: AccountRowDto) => void;
}

function buildLoanBalanceDrafts(
  rows: readonly LoanRowDto[],
  prev?: Record<number, string>,
): Record<number, string> {
  const next: Record<number, string> = {};
  for (const item of rows) {
    const scale = item.account.currency_scale ?? defaultCurrencyScale(item.account.currency);
    next[item.account.id] =
      prev && item.account.id in prev
        ? (prev[item.account.id] ?? "")
        : minorUnitsToEditableString(item.account.balance_minor, scale);
  }
  return next;
}

function buildLoanDetailDrafts(
  rows: readonly LoanRowDto[],
  prev?: Record<number, LoanDetailDraft>,
): Record<number, LoanDetailDraft> {
  const next: Record<number, LoanDetailDraft> = {};
  for (const item of rows) {
    const scale = item.account.currency_scale ?? defaultCurrencyScale(item.account.currency);
    next[item.account.id] =
      prev && item.account.id in prev
        ? prev[item.account.id]!
        : {
            rate_pct: formatBpsRate(item.interest_rate_bps),
            payment_amount: minorUnitsToEditableString(item.payment_amount_minor, scale),
            payment_cadence: item.payment_cadence ?? "",
            next_due_on: item.next_due_on ?? "",
            original_amount: minorUnitsToEditableString(item.original_amount_minor, scale),
            payoff_payment_amount: minorUnitsToEditableString(
              item.payoff_payment_amount_minor,
              scale,
            ),
            payoff_cadence: item.payoff_cadence ?? "",
            payoff_target_date: item.payoff_target_date ?? "",
            linked_property_id:
              item.linked_property_id != null ? String(item.linked_property_id) : "",
          };
  }
  return next;
}

function buildPropValueDrafts(
  rows: readonly PropertyRowDto[],
  reportingScale: number,
  prev?: Record<number, string>,
): Record<number, string> {
  const next: Record<number, string> = {};
  for (const prop of rows) {
    next[prop.id] =
      prev && prop.id in prev
        ? (prev[prop.id] ?? "")
        : minorUnitsToEditableString(prop.value_minor, reportingScale);
  }
  return next;
}

export const LoansPropertyScreen = memo(function LoansPropertyScreen({
  client,
  loansView,
  propertiesView,
  people,
  policies = [],
  loansStatusFilter,
  onLoansStatusFilterChange,
  propertiesStatusFilter,
  onPropertiesStatusFilterChange,
  today,
  reportingCurrency,
  reportingScale,
  onDataUpdated,
  onLockedError,
  onSelectRow,
}: LoansPropertyScreenProps) {
  const { locale, t, formatMoney, formatDate, formatError } = useI18n();
  const activePeople = useMemo(() => people.filter((p) => !p.archived), [people]);
  const [localLoansStatus, setLocalLoansStatus] = useState<AccountStatusFilter>("open");
  const [localPropertiesStatus, setLocalPropertiesStatus] = useState<AccountStatusFilter>("open");
  const effectiveLoansStatus = loansStatusFilter ?? localLoansStatus;
  const effectivePropertiesStatus = propertiesStatusFilter ?? localPropertiesStatus;
  const handleLoansStatusChange = onLoansStatusFilterChange ?? setLocalLoansStatus;
  const handlePropertiesStatusChange = onPropertiesStatusFilterChange ?? setLocalPropertiesStatus;

  const displayedLoans = useMemo(
    () =>
      loansView.rows.filter((item) =>
        matchesStatusFilter(isClosedOnDate(item.account.closed_on, today), effectiveLoansStatus),
      ),
    [loansView.rows, effectiveLoansStatus, today],
  );
  const loanAccountRows = useMemo(() => displayedLoans.map((r) => r.account), [displayedLoans]);
  const effectiveLoansFooter = useMemo(
    () =>
      effectiveLoansStatus === "closed"
        ? computeFilteredFooter(loanAccountRows, loansView.footer, null, reportingCurrency, today)
        : loansView.footer,
    [effectiveLoansStatus, loanAccountRows, loansView.footer, reportingCurrency, today],
  );
  const displayedProperties = useMemo(
    () =>
      propertiesView.rows.filter((prop) =>
        matchesStatusFilter(isClosedOnDate(prop.closed_on, today), effectivePropertiesStatus),
      ),
    [propertiesView.rows, effectivePropertiesStatus, today],
  );

  const [tab, setTab] = useState<"loans" | "property">("property");
  const [banner, setBanner] = useState<{ kind: "success" | "warning" | "error"; text: string } | null>(
    null,
  );
  const { handleError } = useScreenActions({
    client,
    onLockedError,
    onBanner: setBanner,
  });

  // Loan balance + detail drafts
  const [loanBalanceDrafts, setLoanBalanceDrafts] = useState<Record<number, string>>(() =>
    buildLoanBalanceDrafts(loansView.rows),
  );
  const [loanDetailDrafts, setLoanDetailDrafts] = useState<Record<number, LoanDetailDraft>>(() =>
    buildLoanDetailDrafts(loansView.rows),
  );
  const [busyLoanId, setBusyLoanId] = useState<number | null>(null);

  // Property value inline drafts
  const [propValueDrafts, setPropValueDrafts] = useState<Record<number, string>>(() =>
    buildPropValueDrafts(propertiesView.rows, reportingScale),
  );
  const [busyPropId, setBusyPropId] = useState<number | null>(null);

  const prevLoansRowsRef = useRef(loansView.rows);
  const prevPropsRef = useRef({ rows: propertiesView.rows, reportingScale });

  // Property create/edit form state
  const [editingPropId, setEditingPropId] = useState<number | null>(null);
  const [editingPropVersion, setEditingPropVersion] = useState<number>(1);
  const [nickname, setNickname] = useState("");
  const [propKind, setPropKind] = useState<PropertyKind>("primary_residence");
  const [primaryOwnerId, setPrimaryOwnerId] = useState<number>(activePeople[0]?.id ?? 0);
  const [additionalOwnerIds, setAdditionalOwnerIds] = useState<number[]>([]);
  const [street, setStreet] = useState("");
  const [locality, setLocality] = useState("");
  const [region, setRegion] = useState("");
  const [postalCode, setPostalCode] = useState("");
  const [country, setCountry] = useState("");
  const [acquiredOn, setAcquiredOn] = useState("");
  const [closedOn, setClosedOn] = useState("");
  const [valueBasis, setValueBasis] = useState("");
  const [hoaAmount, setHoaAmount] = useState("");
  const [hoaCadence, setHoaCadence] = useState<string>("monthly");
  const [taxAmount, setTaxAmount] = useState("");
  const [taxCadence, setTaxCadence] = useState<string>("annual");
  const [linkedLoanId, setLinkedLoanId] = useState<string>("");
  const [linkedPolicyId, setLinkedPolicyId] = useState<string>("");
  const [propBucket, setPropBucket] = useState<string>("real_estate");
  const [countsTowardNw, setCountsTowardNw] = useState(true);
  const [business, setBusiness] = useState(false);
  const [businessTouched, setBusinessTouched] = useState(false);
  const [propNotes, setPropNotes] = useState("");
  const [propFormBusy, setPropFormBusy] = useState(false);

  useEffect(() => {
    if (activePeople.length > 0 && !activePeople.some((p) => p.id === primaryOwnerId)) {
      setPrimaryOwnerId(activePeople[0]!.id);
    }
  }, [activePeople, primaryOwnerId]);

  // Auto-default business = true when any selected owner is an entity (unless manually toggled).
  useEffect(() => {
    if (editingPropId !== null || businessTouched) {
      return;
    }
    const selectedIds = [primaryOwnerId, ...additionalOwnerIds];
    const hasEntity = selectedIds.some(
      (id) => activePeople.find((p) => p.id === id)?.kind === "entity",
    );
    setBusiness(hasEntity);
  }, [editingPropId, businessTouched, primaryOwnerId, additionalOwnerIds, activePeople]);

  useEffect(() => {
    if (prevLoansRowsRef.current === loansView.rows) {
      return;
    }
    prevLoansRowsRef.current = loansView.rows;
    setLoanBalanceDrafts((prev) => buildLoanBalanceDrafts(loansView.rows, prev));
    setLoanDetailDrafts((prev) => buildLoanDetailDrafts(loansView.rows, prev));
  }, [loansView.rows]);

  useEffect(() => {
    if (
      prevPropsRef.current.rows === propertiesView.rows &&
      prevPropsRef.current.reportingScale === reportingScale
    ) {
      return;
    }
    prevPropsRef.current = { rows: propertiesView.rows, reportingScale };
    setPropValueDrafts((prev) => buildPropValueDrafts(propertiesView.rows, reportingScale, prev));
  }, [propertiesView.rows, reportingScale]);

  const parseLocalOptMoney = (raw: string, scale: number): string | null =>
    parseOptionalMoneyMinor(raw, scale, locale);

  const localizeCadence = (code: string | null | undefined): string => {
    if (!code) return t("balance-unknown-dash");
    const found = CADENCES.find((c) => c.code === code);
    return found ? t(found.labelKey) : code;
  };

  const localizePropertyKind = (code: string): string => {
    const found = PROPERTY_KINDS.find((k) => k.code === code);
    return found ? t(found.labelKey) : code;
  };

  const handleSaveLoanBalance = async (item: LoanRowDto) => {
    const raw = (loanBalanceDrafts[item.account.id] ?? "").trim();
    setBusyLoanId(item.account.id);
    setBanner(null);
    try {
      let amountMinor: string | null = null;
      if (raw.length > 0) {
        try {
          const scale = item.account.currency_scale ?? defaultCurrencyScale(item.account.currency);
          amountMinor = parseLocalOptMoney(raw, scale);
        } catch {
          setBanner({ kind: "error", text: t("register-invalid-money") });
          return;
        }
      }

      const res = await client.saveBalance({
        account_id: item.account.id,
        expected_version: item.account.version,
        idempotency_key: createIdempotencyKey(),
        edit: { kind: "set", amount_minor: amountMinor, as_of: today },
      });
      if (res.outcome === "conflict") {
        setBanner({
          kind: "warning",
          text: t("register-conflict-banner", {
            name: item.account.name,
            version: res.current_version ?? res.row.version,
          }),
        });
      } else {
        setBanner({
          kind: "success",
          text:
            amountMinor === null
              ? t("review-saved-cleared", { name: item.account.name })
              : t("review-saved-applied", { name: item.account.name }),
        });
      }
      setLoanBalanceDrafts((prev) => {
        const next = { ...prev };
        delete next[item.account.id];
        return next;
      });
      await onDataUpdated();
    } catch (err) {
      handleError(err);
    } finally {
      setBusyLoanId(null);
    }
  };

  const handleSaveLoanDetail = async (item: LoanRowDto) => {
    const draft = loanDetailDrafts[item.account.id];
    if (!draft) return;
    const rateBps = parseRatePercentToBps(draft.rate_pct);
    if (rateBps !== null && Number.isNaN(rateBps)) {
      setBanner({ kind: "error", text: formatError("invalid_constraint") });
      return;
    }

    setBusyLoanId(item.account.id);
    setBanner(null);
    try {
      const scale = item.account.currency_scale ?? defaultCurrencyScale(item.account.currency);
      const paymentMinor = parseLocalOptMoney(draft.payment_amount, scale);
      const originalMinor = parseLocalOptMoney(draft.original_amount, scale);
      const payoffMinor = parseLocalOptMoney(draft.payoff_payment_amount, scale);

      await client.setLoanDetail({
        account_id: item.account.id,
        interest_rate_bps: rateBps,
        payment_amount_minor: paymentMinor,
        payment_cadence: draft.payment_cadence || null,
        next_due_on: draft.next_due_on.trim() || null,
        original_amount_minor: originalMinor,
        payoff_payment_amount_minor: payoffMinor,
        payoff_cadence: draft.payoff_cadence || null,
        payoff_target_date: draft.payoff_target_date.trim() || null,
        linked_property_id: draft.linked_property_id ? Number(draft.linked_property_id) : null,
        linked_vehicle_id: item.linked_vehicle_id ?? null,
      });

      setLoanDetailDrafts((prev) => {
        const next = { ...prev };
        delete next[item.account.id];
        return next;
      });
      setBanner({
        kind: "success",
        text: t("lp-loan-detail-saved", { name: item.account.name }),
      });
      await onDataUpdated();
    } catch (err) {
      handleError(err);
    } finally {
      setBusyLoanId(null);
    }
  };

  const handleSavePropertyValue = async (prop: PropertyRowDto, forceClear = false) => {
    const raw = forceClear ? "" : (propValueDrafts[prop.id] ?? "").trim();
    setBusyPropId(prop.id);
    setBanner(null);
    try {
      let amountMinor: string | null = null;
      if (raw.length > 0) {
        try {
          amountMinor = parseLocalOptMoney(raw, reportingScale);
        } catch {
          setBanner({ kind: "error", text: t("register-invalid-money") });
          return;
        }
      }

      await client.savePropertyValue({
        property_id: prop.id,
        expected_version: prop.version,
        amount_minor: amountMinor,
        as_of: today,
      });

      setPropValueDrafts((prev) => {
        const next = { ...prev };
        delete next[prop.id];
        return next;
      });
      setBanner({
        kind: "success",
        text:
          amountMinor === null
            ? t("lp-prop-value-cleared", { name: prop.nickname })
            : t("lp-prop-value-saved", { name: prop.nickname }),
      });
      await onDataUpdated();
    } catch (err) {
      handleError(err);
    } finally {
      setBusyPropId(null);
    }
  };

  const resetPropertyForm = () => {
    setEditingPropId(null);
    setEditingPropVersion(1);
    setNickname("");
    setPropKind("primary_residence");
    setAdditionalOwnerIds([]);
    setStreet("");
    setLocality("");
    setRegion("");
    setPostalCode("");
    setCountry("");
    setAcquiredOn("");
    setClosedOn("");
    setValueBasis("");
    setHoaAmount("");
    setHoaCadence("monthly");
    setTaxAmount("");
    setTaxCadence("annual");
    setLinkedLoanId("");
    setLinkedPolicyId("");
    setPropBucket("real_estate");
    setCountsTowardNw(true);
    setBusinessTouched(false);
    setBusiness(false);
    setPropNotes("");
  };

  const startEditProperty = (prop: PropertyRowDto) => {
    setEditingPropId(prop.id);
    setEditingPropVersion(prop.version);
    setNickname(prop.nickname);
    setPropKind(
      (PROPERTY_KINDS.find((k) => k.code === prop.kind)?.code ?? "other") as PropertyKind,
    );
    setPrimaryOwnerId(prop.owner_ids[0] ?? activePeople[0]?.id ?? 0);
    setAdditionalOwnerIds(prop.owner_ids.slice(1));
    setStreet(prop.street ?? "");
    setLocality(prop.locality ?? "");
    setRegion(prop.region ?? "");
    setPostalCode(prop.postal_code ?? "");
    setCountry(prop.country ?? "");
    setAcquiredOn(prop.acquired_on ?? "");
    setClosedOn(prop.closed_on ?? "");
    setValueBasis(prop.value_basis ?? "");
    setHoaAmount(minorUnitsToEditableString(prop.hoa_amount_minor, reportingScale));
    setHoaCadence(prop.hoa_cadence ?? "monthly");
    setTaxAmount(minorUnitsToEditableString(prop.property_tax_amount_minor, reportingScale));
    setTaxCadence(prop.property_tax_cadence ?? "annual");
    setLinkedLoanId(prop.linked_loan_id != null ? String(prop.linked_loan_id) : "");
    setLinkedPolicyId(prop.linked_policy_id != null ? String(prop.linked_policy_id) : "");
    setPropBucket(prop.bucket || "real_estate");
    setCountsTowardNw(prop.counts_toward_net_worth);
    setBusiness(prop.business);
    setBusinessTouched(true);
    setPropNotes(prop.notes ?? "");
  };

  const handleSubmitProperty = async (e: FormEvent) => {
    e.preventDefault();
    if (!nickname.trim() || !primaryOwnerId) {
      return;
    }
    setPropFormBusy(true);
    setBanner(null);
    try {
      const hoaMinor = parseLocalOptMoney(hoaAmount, reportingScale);
      const taxMinor = parseLocalOptMoney(taxAmount, reportingScale);

      const common = {
        nickname: nickname.trim(),
        kind: propKind,
        street: street.trim() || null,
        locality: locality.trim() || null,
        region: region.trim() || null,
        postal_code: postalCode.trim() || null,
        country: country.trim() || null,
        primary_owner_id: primaryOwnerId,
        additional_owner_ids: additionalOwnerIds.filter((id) => id !== primaryOwnerId),
        acquired_on: acquiredOn.trim() || null,
        closed_on: closedOn.trim() || null,
        value_basis: valueBasis.trim() || null,
        hoa_amount_minor: hoaMinor,
        hoa_cadence: hoaMinor ? hoaCadence || null : null,
        property_tax_amount_minor: taxMinor,
        property_tax_cadence: taxMinor ? taxCadence || null : null,
        linked_loan_id: linkedLoanId ? Number(linkedLoanId) : null,
        linked_policy_id: linkedPolicyId ? Number(linkedPolicyId) : null,
        bucket: propBucket || "real_estate",
        counts_toward_net_worth: countsTowardNw,
        business,
        notes: propNotes.trim() || null,
      };

      if (editingPropId !== null) {
        const updated = await client.updateProperty({
          id: editingPropId,
          expected_version: editingPropVersion,
          ...common,
        });
        setBanner({ kind: "success", text: t("lp-prop-updated", { name: updated.nickname }) });
      } else {
        const created = await client.createProperty(common);
        setBanner({ kind: "success", text: t("lp-prop-created", { name: created.nickname }) });
      }
      resetPropertyForm();
      await onDataUpdated();
    } catch (err) {
      handleError(err);
    } finally {
      setPropFormBusy(false);
    }
  };

  const propFooter =
    effectivePropertiesStatus === "closed"
      ? {
          visible_value_total_minor: "0",
          visible_linked_loan_total_minor: "0",
          visible_equity_total_minor: "0",
          household_value_total_minor: propertiesView.footer.household_value_total_minor,
          visible_excluded_count: 0,
          household_excluded_count: propertiesView.footer.household_excluded_count,
        }
      : propertiesView.footer;
  const propSnapshot = propertiesView.snapshot;

  return (
    <section className="screen-shell screen-shell--fixed">
      <ScreenHeader
        title={t("lp-title")}
        subtitle={t("lp-subtitle")}
        actions={
          <TabBar
            variant="chip"
            ariaLabel={t("lp-title")}
            activeTab={tab}
            tabs={[
              {
                id: "property" as const,
                label: t("lp-tab-property"),
                count: displayedProperties.length,
              },
              { id: "loans" as const, label: t("lp-tab-loans"), count: displayedLoans.length },
            ]}
            onSelect={setTab}
          />
        }
      />

      <div className="field-hint">{t("lp-equity-note")}</div>

      <StatusBanner banner={banner} onDismiss={() => setBanner(null)} testId="lp-banner" />

      {tab === "loans" ? (
        <>
          <div className="screen-filter-bar">
            <StatusFilterBar
              value={effectiveLoansStatus}
              onChange={handleLoansStatusChange}
              testId="loans-status-filter"
            />
            <span className="tag-badge" data-testid="loans-row-count">
              {t("register-row-count", { count: displayedLoans.length })}
            </span>
          </div>

          <section className="review-list-scroll" aria-label={t("lp-tab-loans")} data-testid="loans-list">
            {displayedLoans.length === 0 ? (
              <EmptyState
                message={
                  effectiveLoansStatus === "closed"
                    ? t("status-filter-empty-closed")
                    : t("lp-loans-empty")
                }
              />
            ) : (
              displayedLoans.map((item) => {
                const acct = item.account;
                const isClosed = isClosedOnDate(acct.closed_on, today);
                const scale = acct.currency_scale ?? defaultCurrencyScale(acct.currency);
                const accentColor = ownerAccentColor(acct.is_joint, acct.primary_owner_color);
                const cardStyle = { "--row-owner-accent": accentColor } as CSSProperties;
                const draft = loanDetailDrafts[acct.id];
                const isBusy = busyLoanId === acct.id;
                const subtypeKey = acct.subtype ? LOAN_SUBTYPE_LABELS[acct.subtype] : undefined;

                return (
                  <article
                    key={acct.id}
                    className={isClosed ? "inv-card inv-card--closed" : "inv-card"}
                    style={cardStyle}
                    data-testid={`loan-row-${acct.id}`}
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
                        {subtypeKey && <span className="tag-badge">{t(subtypeKey)}</span>}
                        <span className="tag-badge">{localizeBucket(acct.bucket, t)}</span>
                        {isClosed && (
                          <ClosedBadge
                            closedOn={acct.closed_on}
                            testId={`loan-closed-badge-${acct.id}`}
                          />
                        )}
                        <StalenessBadge staleness={acct.staleness} />
                        {acct.is_joint && (
                          <span className="tag-badge tag-badge--joint">{t("badge-joint")}</span>
                        )}
                        {item.linked_property_nickname && (
                          <span className="tag-badge">
                            {t("lp-loan-linked-property")}: {item.linked_property_nickname}
                          </span>
                        )}
                      </div>
                      <button
                        type="button"
                        className="btn-sm btn-subtle"
                        onClick={() => onSelectRow(acct)}
                      >
                        {t("register-inspect-row")}
                      </button>
                    </div>

                    <div className="inv-amounts-row">
                      <div className="metric-item">
                        <span className="metric-label">{t("col-balance")}</span>
                        <span className="mono-num text-strong">
                          {formatMoney(acct.balance_minor, acct.currency, scale)}
                        </span>
                      </div>

                      <div className="quotes-form-inline">
                        <input
                          type="text"
                          className="mono-num"
                          style={{ width: "145px" }}
                          aria-label={`${acct.name} ${t("col-balance")}`}
                          value={loanBalanceDrafts[acct.id] ?? ""}
                          disabled={isBusy}
                          onChange={(e) =>
                            setLoanBalanceDrafts((prev) => ({
                              ...prev,
                              [acct.id]: e.target.value,
                            }))
                          }
                        />
                        <button
                          type="button"
                          className="btn-primary btn-sm"
                          disabled={isBusy}
                          onClick={() => void handleSaveLoanBalance(item)}
                        >
                          {t("review-save")}
                        </button>
                      </div>
                    </div>

                    {draft && (
                      <div className="inv-detail-editor">
                        <label className="field" style={{ width: "110px" }}>
                          <span className="field-label">{t("lp-loan-rate")}</span>
                          <input
                            type="text"
                            className="mono-num"
                            aria-label={`${acct.name} ${t("lp-loan-rate")}`}
                            placeholder="6.25"
                            value={draft.rate_pct}
                            disabled={isBusy}
                            onChange={(e) =>
                              setLoanDetailDrafts((prev) => ({
                                ...prev,
                                [acct.id]: { ...draft, rate_pct: e.target.value },
                              }))
                            }
                          />
                        </label>

                        <label className="field" style={{ width: "130px" }}>
                          <span className="field-label">{t("lp-loan-payment")}</span>
                          <input
                            type="text"
                            className="mono-num"
                            aria-label={`${acct.name} ${t("lp-loan-payment")}`}
                            value={draft.payment_amount}
                            disabled={isBusy}
                            onChange={(e) =>
                              setLoanDetailDrafts((prev) => ({
                                ...prev,
                                [acct.id]: { ...draft, payment_amount: e.target.value },
                              }))
                            }
                          />
                        </label>

                        <label className="field">
                          <span className="field-label">{t("lp-loan-cadence")}</span>
                          <select
                            aria-label={`${acct.name} ${t("lp-loan-cadence")}`}
                            value={draft.payment_cadence}
                            disabled={isBusy}
                            onChange={(e) =>
                              setLoanDetailDrafts((prev) => ({
                                ...prev,
                                [acct.id]: { ...draft, payment_cadence: e.target.value },
                              }))
                            }
                          >
                            <option value="">{t("lp-loan-linked-none")}</option>
                            {CADENCES.map((c) => (
                              <option key={c.code} value={c.code}>
                                {t(c.labelKey)}
                              </option>
                            ))}
                          </select>
                        </label>

                        <label className="field" style={{ width: "140px" }}>
                          <span className="field-label">{t("lp-loan-next-due")}</span>
                          <input
                            type="text"
                            className="mono-num"
                            aria-label={`${acct.name} ${t("lp-loan-next-due")}`}
                            placeholder="YYYY-MM-DD"
                            value={draft.next_due_on}
                            disabled={isBusy}
                            onChange={(e) =>
                              setLoanDetailDrafts((prev) => ({
                                ...prev,
                                [acct.id]: { ...draft, next_due_on: e.target.value },
                              }))
                            }
                          />
                        </label>

                        <label className="field" style={{ width: "130px" }}>
                          <span className="field-label">{t("lp-loan-original")}</span>
                          <input
                            type="text"
                            className="mono-num"
                            aria-label={`${acct.name} ${t("lp-loan-original")}`}
                            value={draft.original_amount}
                            disabled={isBusy}
                            onChange={(e) =>
                              setLoanDetailDrafts((prev) => ({
                                ...prev,
                                [acct.id]: { ...draft, original_amount: e.target.value },
                              }))
                            }
                          />
                        </label>

                        <label className="field" style={{ width: "130px" }}>
                          <span className="field-label">{t("lp-loan-payoff-amount")}</span>
                          <input
                            type="text"
                            className="mono-num"
                            aria-label={`${acct.name} ${t("lp-loan-payoff-amount")}`}
                            value={draft.payoff_payment_amount}
                            disabled={isBusy}
                            onChange={(e) =>
                              setLoanDetailDrafts((prev) => ({
                                ...prev,
                                [acct.id]: { ...draft, payoff_payment_amount: e.target.value },
                              }))
                            }
                          />
                        </label>

                        <label className="field">
                          <span className="field-label">{t("lp-loan-payoff-cadence")}</span>
                          <select
                            aria-label={`${acct.name} ${t("lp-loan-payoff-cadence")}`}
                            value={draft.payoff_cadence}
                            disabled={isBusy}
                            onChange={(e) =>
                              setLoanDetailDrafts((prev) => ({
                                ...prev,
                                [acct.id]: { ...draft, payoff_cadence: e.target.value },
                              }))
                            }
                          >
                            <option value="">{t("lp-loan-linked-none")}</option>
                            {CADENCES.map((c) => (
                              <option key={c.code} value={c.code}>
                                {t(c.labelKey)}
                              </option>
                            ))}
                          </select>
                        </label>

                        <label className="field" style={{ width: "145px" }}>
                          <span className="field-label">{t("lp-loan-payoff-target")}</span>
                          <input
                            type="text"
                            className="mono-num"
                            aria-label={`${acct.name} ${t("lp-loan-payoff-target")}`}
                            placeholder="YYYY-MM-DD"
                            value={draft.payoff_target_date}
                            disabled={isBusy}
                            onChange={(e) =>
                              setLoanDetailDrafts((prev) => ({
                                ...prev,
                                [acct.id]: { ...draft, payoff_target_date: e.target.value },
                              }))
                            }
                          />
                        </label>

                        <label className="field">
                          <span className="field-label">{t("lp-loan-linked-property")}</span>
                          <select
                            aria-label={`${acct.name} ${t("lp-loan-linked-property")}`}
                            value={draft.linked_property_id}
                            disabled={isBusy}
                            onChange={(e) =>
                              setLoanDetailDrafts((prev) => ({
                                ...prev,
                                [acct.id]: { ...draft, linked_property_id: e.target.value },
                              }))
                            }
                          >
                            <option value="">{t("lp-loan-linked-none")}</option>
                            {propertiesView.rows.map((p) => (
                              <option key={p.id} value={String(p.id)}>
                                {p.nickname}
                              </option>
                            ))}
                          </select>
                        </label>

                        <button
                          type="button"
                          className="btn-primary btn-sm"
                          disabled={isBusy}
                          onClick={() => void handleSaveLoanDetail(item)}
                        >
                          {t("lp-loan-save-detail")}
                        </button>
                      </div>
                    )}
                  </article>
                );
              })
            )}
          </section>

          <FooterAndSnapshot
            footer={effectiveLoansFooter}
            snapshot={loansView.snapshot}
            rows={loanAccountRows}
            reportingCurrency={reportingCurrency}
            reportingScale={reportingScale}
            isFiltered={true}
            today={today}
          />
        </>
      ) : (
        <>
          <div className="screen-filter-bar">
            <StatusFilterBar
              value={effectivePropertiesStatus}
              onChange={handlePropertiesStatusChange}
              testId="properties-status-filter"
            />
            <span className="tag-badge" data-testid="properties-row-count">
              {t("register-row-count", { count: displayedProperties.length })}
            </span>
          </div>

          <div className="investments-layout">
            {/* Property Cards */}
            <section
              className="investments-list"
              aria-label={t("lp-tab-property")}
              data-testid="property-list"
            >
              {displayedProperties.length === 0 ? (
                <EmptyState
                  message={
                    effectivePropertiesStatus === "closed"
                      ? t("status-filter-empty-closed-properties")
                      : t("lp-prop-empty")
                  }
                />
              ) : (
                displayedProperties.map((prop) => {
                  const isClosed = isClosedOnDate(prop.closed_on, today);
                  const accentColor = prop.is_joint
                    ? "var(--color-joint-accent)"
                    : prop.primary_owner_color || "var(--accent)";
                  const cardStyle = { "--row-owner-accent": accentColor } as CSSProperties;
                  const isBusy = busyPropId === prop.id;
                  const addressParts = [
                    prop.street,
                    prop.locality,
                    prop.region,
                    prop.postal_code,
                    prop.country,
                  ].filter(Boolean);

                  return (
                    <article
                      key={prop.id}
                      className={isClosed ? "inv-card inv-card--closed" : "inv-card"}
                      style={cardStyle}
                      data-testid={`property-row-${prop.id}`}
                    >
                      <div className="inv-card-header">
                        <div className="review-card-title-row">
                          {!prop.is_joint && prop.primary_owner_color && (
                            <span
                              className="owner-dot"
                              style={{ background: prop.primary_owner_color }}
                              aria-hidden="true"
                            />
                          )}
                          <strong>{prop.nickname}</strong>
                          <span className="tag-badge">{localizePropertyKind(prop.kind)}</span>
                          <span className="tag-badge">{localizeBucket(prop.bucket, t)}</span>
                          {prop.is_joint && (
                            <span className="tag-badge tag-badge--joint">{t("badge-joint")}</span>
                          )}
                          {prop.business && <span className="tag-badge">{t("badge-business")}</span>}
                          {isClosed && (
                            <ClosedBadge
                              closedOn={prop.closed_on}
                              testId={`property-closed-badge-${prop.id}`}
                            />
                          )}
                        </div>

                        <button
                          type="button"
                          className="btn-sm"
                          onClick={() => startEditProperty(prop)}
                        >
                          {t("lp-prop-edit-btn")}
                        </button>
                      </div>

                      {addressParts.length > 0 && (
                        <div className="field-hint">{addressParts.join(", ")}</div>
                      )}

                      <div className="inv-amounts-row">
                        <div className="metric-item" data-testid={`property-value-${prop.id}`}>
                          <span className="metric-label">{t("lp-prop-value-label")}</span>
                          <span className="mono-num text-strong">
                            {formatMoney(prop.value_minor, reportingCurrency, reportingScale)}
                          </span>
                          {prop.value_as_of && (
                            <span className="field-hint">{formatDate(prop.value_as_of)}</span>
                          )}
                        </div>

                        <div className="metric-item" data-testid={`property-loan-${prop.id}`}>
                          <span className="metric-label">
                            {t("lp-prop-linked-loan-balance")}
                            {prop.linked_loan_name ? ` (${prop.linked_loan_name})` : ""}
                          </span>
                          <span className="mono-num text-strong">
                            {formatMoney(
                              prop.linked_loan_balance_minor,
                              reportingCurrency,
                              reportingScale,
                            )}
                          </span>
                        </div>

                        <div className="metric-item" data-testid={`property-equity-${prop.id}`}>
                          <span className="metric-label">{t("lp-prop-equity-label")}</span>
                          <span className="mono-num text-strong">
                            {formatMoney(prop.equity_minor, reportingCurrency, reportingScale)}
                          </span>
                        </div>

                        <div className="metric-item">
                          <span className="metric-label">{t("col-owners")}</span>
                          <span>{prop.owner_names.join(", ")}</span>
                        </div>

                        {prop.hoa_amount_minor && (
                          <div className="metric-item">
                            <span className="metric-label">{t("lp-prop-hoa-amount")}</span>
                            <span className="mono-num">
                              {formatMoney(
                                prop.hoa_amount_minor,
                                reportingCurrency,
                                reportingScale,
                              )}{" "}
                              ({localizeCadence(prop.hoa_cadence)})
                            </span>
                          </div>
                        )}

                        {prop.property_tax_amount_minor && (
                          <div className="metric-item">
                            <span className="metric-label">{t("lp-prop-tax-amount")}</span>
                            <span className="mono-num">
                              {formatMoney(
                                prop.property_tax_amount_minor,
                                reportingCurrency,
                                reportingScale,
                              )}{" "}
                              ({localizeCadence(prop.property_tax_cadence)})
                            </span>
                          </div>
                        )}
                      </div>

                      <div className="inv-detail-editor">
                        <input
                          type="text"
                          className="mono-num"
                          style={{ width: "170px" }}
                          aria-label={`${prop.nickname} ${t("lp-prop-value-label")}`}
                          placeholder={t("lp-prop-value-placeholder")}
                          value={propValueDrafts[prop.id] ?? ""}
                          disabled={isBusy}
                          onChange={(e) =>
                            setPropValueDrafts((prev) => ({
                              ...prev,
                              [prop.id]: e.target.value,
                            }))
                          }
                        />
                        <button
                          type="button"
                          className="btn-primary btn-sm"
                          disabled={isBusy}
                          onClick={() => void handleSavePropertyValue(prop, false)}
                        >
                          {t("lp-prop-save-value")}
                        </button>
                        <button
                          type="button"
                          className="btn-sm btn-subtle"
                          disabled={isBusy}
                          onClick={() => void handleSavePropertyValue(prop, true)}
                        >
                          {t("lp-prop-clear-value")}
                        </button>
                      </div>
                    </article>
                  );
                })
              )}
            </section>

            {/* Right: Create / Edit Property Form */}
            <aside className="quotes-panel" data-testid="property-form-panel">
              <section className="secret-box">
                <strong>
                  {editingPropId !== null ? t("lp-prop-edit-title") : t("lp-prop-add-title")}
                </strong>

                {activePeople.length === 0 ? (
                  <div className="field-hint">{t("dialog-account-need-person")}</div>
                ) : (
                  <form className="form-grid" onSubmit={(e) => void handleSubmitProperty(e)}>
                    <label className="field">
                      <span className="field-label">{t("lp-prop-nickname")}</span>
                      <input
                        type="text"
                        required
                        aria-label={t("lp-prop-nickname")}
                        value={nickname}
                        onChange={(e) => setNickname(e.target.value)}
                      />
                    </label>

                    <div className="form-grid-2">
                      <label className="field">
                        <span className="field-label">{t("lp-prop-kind")}</span>
                        <select
                          aria-label={t("lp-prop-kind")}
                          value={propKind}
                          onChange={(e) => setPropKind(e.target.value as PropertyKind)}
                        >
                          {PROPERTY_KINDS.map((k) => (
                            <option key={k.code} value={k.code}>
                              {t(k.labelKey)}
                            </option>
                          ))}
                        </select>
                      </label>

                      <label className="field">
                        <span className="field-label">{t("dialog-account-primary-owner")}</span>
                        <select
                          aria-label={t("dialog-account-primary-owner")}
                          value={primaryOwnerId}
                          onChange={(e) => setPrimaryOwnerId(Number(e.target.value))}
                        >
                          {activePeople.map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.preferred_name}
                            </option>
                          ))}
                        </select>
                      </label>
                    </div>

                    <AdditionalOwnersPicker
                      label={t("dialog-account-additional-owners")}
                      people={activePeople}
                      primaryOwnerId={primaryOwnerId}
                      selectedIds={additionalOwnerIds}
                      disabled={propFormBusy}
                      onToggle={(personId) =>
                        setAdditionalOwnerIds((prev) =>
                          prev.includes(personId)
                            ? prev.filter((id) => id !== personId)
                            : [...prev, personId],
                        )
                      }
                    />

                    <div className="form-grid-2">
                      <label className="field">
                        <span className="field-label">{t("lp-prop-linked-loan")}</span>
                        <select
                          aria-label={t("lp-prop-linked-loan")}
                          value={linkedLoanId}
                          onChange={(e) => setLinkedLoanId(e.target.value)}
                        >
                          <option value="">{t("lp-loan-linked-none")}</option>
                          {loansView.rows.map((l) => (
                            <option key={l.account.id} value={String(l.account.id)}>
                              {l.account.name}
                            </option>
                          ))}
                        </select>
                      </label>

                      <label className="field">
                        <span className="field-label">{t("lp-prop-value-basis")}</span>
                        <input
                          type="text"
                          aria-label={t("lp-prop-value-basis")}
                          value={valueBasis}
                          onChange={(e) => setValueBasis(e.target.value)}
                        />
                      </label>
                    </div>

                    {policies.length > 0 && (
                      <label className="field">
                        <span className="field-label">{t("lp-prop-linked-policy")}</span>
                        <select
                          aria-label={t("lp-prop-linked-policy")}
                          value={linkedPolicyId}
                          onChange={(e) => setLinkedPolicyId(e.target.value)}
                        >
                          <option value="">{t("lp-loan-linked-none")}</option>
                          {policies.map((pol) => (
                            <option key={pol.id} value={String(pol.id)}>
                              {pol.carrier_name} ({pol.policy_type})
                            </option>
                          ))}
                        </select>
                      </label>
                    )}

                    <div className="form-grid-2">
                      <label className="field">
                        <span className="field-label">{t("lp-prop-acquired-on")}</span>
                        <input
                          type="text"
                          className="mono-num"
                          placeholder="YYYY-MM-DD"
                          aria-label={t("lp-prop-acquired-on")}
                          value={acquiredOn}
                          onChange={(e) => setAcquiredOn(e.target.value)}
                        />
                      </label>
                      <label className="field">
                        <span className="field-label">{t("lp-prop-closed-on")}</span>
                        <input
                          type="text"
                          className="mono-num"
                          placeholder="YYYY-MM-DD"
                          aria-label={t("lp-prop-closed-on")}
                          value={closedOn}
                          onChange={(e) => setClosedOn(e.target.value)}
                        />
                      </label>
                    </div>

                    <div className="form-grid-2">
                      <label className="field">
                        <span className="field-label">{t("lp-prop-hoa-amount")}</span>
                        <input
                          type="text"
                          className="mono-num"
                          aria-label={t("lp-prop-hoa-amount")}
                          value={hoaAmount}
                          onChange={(e) => setHoaAmount(e.target.value)}
                        />
                      </label>
                      <label className="field">
                        <span className="field-label">{t("lp-prop-hoa-cadence")}</span>
                        <select
                          aria-label={t("lp-prop-hoa-cadence")}
                          value={hoaCadence}
                          onChange={(e) => setHoaCadence(e.target.value)}
                        >
                          {CADENCES.map((c) => (
                            <option key={c.code} value={c.code}>
                              {t(c.labelKey)}
                            </option>
                          ))}
                        </select>
                      </label>
                    </div>

                    <div className="form-grid-2">
                      <label className="field">
                        <span className="field-label">{t("lp-prop-tax-amount")}</span>
                        <input
                          type="text"
                          className="mono-num"
                          aria-label={t("lp-prop-tax-amount")}
                          value={taxAmount}
                          onChange={(e) => setTaxAmount(e.target.value)}
                        />
                      </label>
                      <label className="field">
                        <span className="field-label">{t("lp-prop-tax-cadence")}</span>
                        <select
                          aria-label={t("lp-prop-tax-cadence")}
                          value={taxCadence}
                          onChange={(e) => setTaxCadence(e.target.value)}
                        >
                          {CADENCES.map((c) => (
                            <option key={c.code} value={c.code}>
                              {t(c.labelKey)}
                            </option>
                          ))}
                        </select>
                      </label>
                    </div>

                    <label className="field">
                      <span className="field-label">{t("lp-prop-street")}</span>
                      <input
                        type="text"
                        aria-label={t("lp-prop-street")}
                        value={street}
                        onChange={(e) => setStreet(e.target.value)}
                      />
                    </label>

                    <div className="form-grid-2">
                      <label className="field">
                        <span className="field-label">{t("lp-prop-locality")}</span>
                        <input
                          type="text"
                          aria-label={t("lp-prop-locality")}
                          value={locality}
                          onChange={(e) => setLocality(e.target.value)}
                        />
                      </label>
                      <label className="field">
                        <span className="field-label">{t("lp-prop-region")}</span>
                        <input
                          type="text"
                          aria-label={t("lp-prop-region")}
                          value={region}
                          onChange={(e) => setRegion(e.target.value)}
                        />
                      </label>
                    </div>

                    <div className="form-grid-2">
                      <label className="field">
                        <span className="field-label">{t("lp-prop-postal")}</span>
                        <input
                          type="text"
                          aria-label={t("lp-prop-postal")}
                          value={postalCode}
                          onChange={(e) => setPostalCode(e.target.value)}
                        />
                      </label>
                      <label className="field">
                        <span className="field-label">{t("lp-prop-country")}</span>
                        <input
                          type="text"
                          aria-label={t("lp-prop-country")}
                          value={country}
                          onChange={(e) => setCountry(e.target.value)}
                        />
                      </label>
                    </div>

                    <label className="checkbox-field checkbox-field--center">
                      <input
                        type="checkbox"
                        checked={countsTowardNw}
                        onChange={(e) => setCountsTowardNw(e.target.checked)}
                      />
                      <span>{t("lp-prop-counts-nw")}</span>
                    </label>

                    <label className="checkbox-field checkbox-field--center">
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

                    <label className="field">
                      <span className="field-label">{t("col-notes")}</span>
                      <textarea
                        rows={2}
                        aria-label={t("col-notes")}
                        value={propNotes}
                        onChange={(e) => setPropNotes(e.target.value)}
                      />
                    </label>

                    <div className="btn-row">
                      <button
                        type="submit"
                        className="btn-primary btn-sm"
                        disabled={propFormBusy || !nickname.trim()}
                      >
                        {t("dialog-save")}
                      </button>
                      {editingPropId !== null && (
                        <button
                          type="button"
                          className="btn-sm btn-subtle"
                          onClick={resetPropertyForm}
                        >
                          {t("dialog-cancel")}
                        </button>
                      )}
                    </div>
                  </form>
                )}
              </section>
            </aside>
          </div>

          {/* Dedicated Property Footer + Today's Snapshot */}
          <section className="footer-strip" data-testid="property-footer">
            <div className="footer-metrics">
              <div className="metric-item" data-testid="prop-footer-value">
                <span className="metric-label">{t("lp-prop-footer-value")}</span>
                <span className="metric-value">
                  {formatMoney(
                    propFooter.visible_value_total_minor,
                    reportingCurrency,
                    reportingScale,
                  )}
                </span>
              </div>
              <div className="metric-item" data-testid="prop-footer-loans">
                <span className="metric-label">{t("lp-prop-footer-loans")}</span>
                <span className="metric-value">
                  {formatMoney(
                    propFooter.visible_linked_loan_total_minor,
                    reportingCurrency,
                    reportingScale,
                  )}
                </span>
              </div>
              <div className="metric-item" data-testid="prop-footer-equity">
                <span className="metric-label">{t("lp-prop-footer-equity")}</span>
                <span className="metric-value">
                  {formatMoney(
                    propFooter.visible_equity_total_minor,
                    reportingCurrency,
                    reportingScale,
                  )}
                </span>
              </div>
              <div className="metric-item" data-testid="prop-footer-excluded">
                <span className="metric-label">
                  {t("footer-excluded", { count: propFooter.visible_excluded_count })}
                </span>
                <span className="metric-value">{propFooter.visible_excluded_count}</span>
              </div>
            </div>

            <SnapshotSummaryBar
              snapshot={propSnapshot}
              reportingCurrency={reportingCurrency}
              reportingScale={reportingScale}
            />
          </section>
        </>
      )}
    </section>
  );
});
