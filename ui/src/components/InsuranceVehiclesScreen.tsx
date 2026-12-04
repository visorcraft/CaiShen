import { LedgerWriteButton, LedgerWriteForm, LedgerWriteInput, LedgerWriteSelect } from "./LedgerWriteControls";
import { useSearchTarget } from "@/hooks/useSearchTarget";
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type FormEvent } from "react";
import { useI18n } from "@/i18n/I18nProvider";
import { getCachedCollator, minorUnitsToEditableString } from "@/i18n/format";
import type { StaticMessageId } from "@/i18n/keys";
import { IpcClientError, normalizeIpcError, type CaiShenClient } from "@/ipc/client";
import { beginEditorSecretLoad } from "./revealEditorSecrets";
import type {
  AccountRowDto,
  MinorUnitsString,
  PersonDto,
  PolicyRowDto,
  PropertyRowDto,
  VehicleRowDto,
  ViewMode,
} from "@/ipc/types";
import { BeneficiariesEditor, type BeneficiaryDraftRow } from "./BeneficiariesEditor";
import { CollapsibleFormCard } from "./CollapsibleFormCard";
import { DateInputWithToday } from "./DateInputWithToday";
import { EmptyState } from "./EmptyState";
import { FilterPillBar } from "./FilterPillBar";
import {
  InsuranceKpiStrip,
  computeInsuranceCoverageSummary,
  computeInsuranceKpis,
  computePolicyCoverageTotals,
  type InsuranceCoverageSummary,
} from "./InsuranceKpiStrip";
import { InsuranceRenewalCountdownPill } from "./InsuranceRenewalCountdownPill";
import { MaskedMoneyValue, useNoPeekInputMask } from "./MaskedValue";
import { PasswordInput } from "./PasswordInput";
import { useGlobalPersonFilter, useReportGlobalPersonCounts } from "@/hooks/useGlobalPersonFilter";
import { PersonFilterBar } from "./PersonFilterBar";
import { CollapsibleHeaderSection, HeaderSummaryAmount, ScreenHeader, withScreenChrome } from "./ScreenHeader";
import { SecretFieldControl } from "./SecretFieldControl";
import { localizeBucket } from "./StalenessBadge";
import { StatusBanner, type BannerMessage } from "./StatusBanner";
import {
  ClosedBadge,
  StatusFilterBar,
  computeStatusCounts,
  isPolicyInactive,
  matchesStatusFilter,
  type AccountStatusFilter,
} from "./StatusFilterBar";
import { InsuranceSpreadsheet, ViewModeToggle } from "./spreadsheet";
import { copyPlainText, useContextMenu, type ContextMenuEntry } from "./ContextMenu";
import { useConfirmDialog } from "./ConfirmDialog";
import { useToast } from "./ToastProvider";
import {
  STANDARD_CADENCES,
  bpsToEditablePercent,
  ownerAccentColor,
  parseOptionalMoneyMinor,
  parsePercentToBps,
} from "./formHelpers";
import { useScreenActions } from "./useScreenActions";
import { useSecretActions } from "./useSecretActions";

const SEEDED_POLICY_TYPES = ["home", "auto", "umbrella", "life", "renters", "other"] as const;
const POLICY_TYPE_ORDER = [
  "auto",
  "home",
  "life",
  "health",
  "umbrella",
  "renters",
  "disability",
  "other",
] as const;
const POLICY_TYPE_LABEL_KEYS: Record<string, StaticMessageId> = {
  auto: "ins-type-auto",
  home: "ins-type-home",
  life: "ins-type-life",
  health: "ins-type-health",
  umbrella: "ins-type-umbrella",
  renters: "ins-type-renters",
  disability: "ins-type-disability",
  other: "ins-type-other",
};
const CADENCES = STANDARD_CADENCES;

export { computeInsuranceCoverageSummary, type InsuranceCoverageSummary };

function normalizePolicyType(raw: string): string {
  return raw.trim().toLowerCase();
}

interface CoverageDraft {
  name: string;
  limit: string;
  deductible: string;
  alloc: string;
  vehicle_id: string;
}

export interface InsuranceVehiclesScreenProps {
  client: CaiShenClient;
  policies: PolicyRowDto[];
  vehicles?: VehicleRowDto[];
  people: PersonDto[];
  accounts: AccountRowDto[];
  properties: PropertyRowDto[];
  policiesStatusFilter?: AccountStatusFilter;
  onPoliciesStatusFilterChange?: (next: AccountStatusFilter) => void;
  viewMode?: ViewMode;
  onChangeViewMode?: (next: ViewMode) => void;
  maskAmounts?: boolean;
  enterAdvancesRow?: boolean;
  confirmBeforeDelete?: boolean;
  today: string;
  lockEpoch: number;
  reportingCurrency: string;
  reportingScale: number;
  onDataUpdated: () => Promise<void>;
  onLockedError: () => void;
}

function buildPolicyCashValueDrafts(
  policies: readonly PolicyRowDto[],
  reportingScale: number,
  prev?: Record<number, string>,
): Record<number, string> {
  const next: Record<number, string> = {};
  for (const p of policies) {
    next[p.id] =
      prev && p.id in prev
        ? (prev[p.id] ?? "")
        : minorUnitsToEditableString(p.cash_value_minor, reportingScale);
  }
  return next;
}

function buildPolicyCoverageDrafts(
  policies: readonly PolicyRowDto[],
  reportingScale: number,
  prev?: Record<number, CoverageDraft[]>,
): Record<number, CoverageDraft[]> {
  const next: Record<number, CoverageDraft[]> = {};
  for (const p of policies) {
    next[p.id] =
      prev && p.id in prev
        ? prev[p.id]!
        : p.coverages.map((c) => ({
            name: c.name,
            limit: minorUnitsToEditableString(c.limit_amount_minor, reportingScale),
            deductible: minorUnitsToEditableString(c.deductible_amount_minor, reportingScale),
            alloc: minorUnitsToEditableString(c.premium_allocation_minor, reportingScale),
            vehicle_id: c.vehicle_id != null ? String(c.vehicle_id) : "",
          }));
  }
  return next;
}

function buildPolicyBeneficiaryDrafts(
  policies: readonly PolicyRowDto[],
  prev?: Record<number, BeneficiaryDraftRow[]>,
): Record<number, BeneficiaryDraftRow[]> {
  const next: Record<number, BeneficiaryDraftRow[]> = {};
  for (const p of policies) {
    next[p.id] =
      prev && p.id in prev
        ? prev[p.id]!
        : p.beneficiaries.map((b) => ({
            person_id: b.person_id,
            percent: bpsToEditablePercent(b.percent_bps),
          }));
  }
  return next;
}

export const InsuranceVehiclesScreen = withScreenChrome(function InsuranceVehiclesScreen({
  client,
  policies,
  vehicles = [],
  people,
  accounts,
  properties,
  policiesStatusFilter: controlledPoliciesStatusFilter,
  onPoliciesStatusFilterChange,
  viewMode = "boxes",
  onChangeViewMode,
  maskAmounts = false,
  enterAdvancesRow = true,
  confirmBeforeDelete = true,
  today,
  lockEpoch,
  reportingCurrency,
  reportingScale,
  onDataUpdated,
  onLockedError,
}: InsuranceVehiclesScreenProps) {
  const { locale, t, formatMoney, formatDate, formatError } = useI18n();
  const { confirm } = useConfirmDialog();
  const { pushToast } = useToast();
  const noPeekInput = useNoPeekInputMask(maskAmounts, lockEpoch);
  const { openContextMenu } = useContextMenu();
  const collator = useMemo(() => getCachedCollator(locale), [locale]);
  const activePeople = useMemo(() => people.filter((p) => !p.archived), [people]);
  const searchTarget = useSearchTarget();
  const searchTable = searchTarget?.table;
  const searchTargetKey = searchTarget ? `${searchTarget.table}:${searchTarget.record_id}` : null;
  const [localPoliciesStatusFilter, setLocalPoliciesStatusFilter] = useState<AccountStatusFilter>(
    searchTable === "policy" ? "all" : "open",
  );
  const [searchPolicyFilterOverriddenKey, setSearchPolicyFilterOverriddenKey] = useState<
    string | null
  >(null);
  const deletingPolicyIdsRef = useRef<Set<number>>(new Set());
  useEffect(() => {
    if (!searchTargetKey && searchPolicyFilterOverriddenKey !== null) {
      setSearchPolicyFilterOverriddenKey(null);
    }
  }, [searchPolicyFilterOverriddenKey, searchTargetKey]);
  const basePoliciesStatusFilter = controlledPoliciesStatusFilter ?? localPoliciesStatusFilter;
  const policiesStatusFilter: AccountStatusFilter =
    searchTable === "policy" && searchPolicyFilterOverriddenKey !== searchTargetKey
      ? "all"
      : basePoliciesStatusFilter;
  const setPoliciesStatusFilter = useCallback(
    (next: AccountStatusFilter) => {
      if (searchTable === "policy" && searchTargetKey) {
        setSearchPolicyFilterOverriddenKey(searchTargetKey);
      }
      if (onPoliciesStatusFilterChange) {
        onPoliciesStatusFilterChange(next);
      } else {
        setLocalPoliciesStatusFilter(next);
      }
    },
    [onPoliciesStatusFilterChange, searchTable, searchTargetKey],
  );
  const globalPersonFilter = useGlobalPersonFilter();
  const [localPersonId, setLocalPersonId] = useState<number | null>(null);
  const selectedPersonId = globalPersonFilter ? globalPersonFilter.selectedPersonId : localPersonId;
  const setSelectedPersonId = globalPersonFilter?.setSelectedPersonId ?? setLocalPersonId;
  const [selectedPolicyType, setSelectedPolicyType] = useState<string | null>(null);

  useEffect(() => {
    if (localPersonId !== null && !activePeople.some((p) => p.id === localPersonId)) {
      setLocalPersonId(null);
    }
  }, [activePeople, localPersonId]);

  const policyStatusCounts = useMemo(
    () =>
      computeStatusCounts(
        policies,
        (p) => isPolicyInactive(p.term_end, today),
        policiesStatusFilter,
        true,
      ),
    [policies, policiesStatusFilter, today],
  );

  const statusFilteredPolicies = useMemo(
    () =>
      policies.filter((p) =>
        matchesStatusFilter(isPolicyInactive(p.term_end, today), policiesStatusFilter),
      ),
    [policies, policiesStatusFilter, today],
  );

  const policyCountsByPerson = useMemo(() => {
    const counts = new Map<number, number>();
    for (const p of statusFilteredPolicies) {
      for (const ownerId of new Set(p.owner_ids)) {
        counts.set(ownerId, (counts.get(ownerId) ?? 0) + 1);
      }
    }
    return counts;
  }, [statusFilteredPolicies]);

  const personFilteredPolicies = useMemo(
    () =>
      selectedPersonId === null
        ? statusFilteredPolicies
        : statusFilteredPolicies.filter((p) => p.owner_ids.includes(selectedPersonId)),
    [selectedPersonId, statusFilteredPolicies],
  );

  const displayedPolicies = useMemo(
    () =>
      selectedPolicyType === null
        ? personFilteredPolicies
        : personFilteredPolicies.filter(
            (p) => normalizePolicyType(p.policy_type) === selectedPolicyType,
          ),
    [personFilteredPolicies, selectedPolicyType],
  );

  const policyTypeOptions = useMemo(() => {
    const typeSamples = new Map<string, string>();
    for (const p of statusFilteredPolicies) {
      const key = normalizePolicyType(p.policy_type);
      if (!key) continue;
      if (!typeSamples.has(key)) {
        typeSamples.set(key, p.policy_type.trim());
      }
    }
    if (selectedPolicyType && !typeSamples.has(selectedPolicyType)) {
      typeSamples.set(selectedPolicyType, selectedPolicyType);
    }

    const counts = new Map<string, number>();
    for (const p of personFilteredPolicies) {
      const key = normalizePolicyType(p.policy_type);
      if (!key) continue;
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }

    return Array.from(typeSamples.entries())
      .map(([key, rawSample]) => {
        const labelKey = POLICY_TYPE_LABEL_KEYS[key];
        const label = labelKey ? t(labelKey) : rawSample;
        return {
          key,
          label,
          count: counts.get(key) ?? 0,
        };
      })
      .sort((a, b) => {
        const ia = POLICY_TYPE_ORDER.indexOf(a.key as (typeof POLICY_TYPE_ORDER)[number]);
        const ib = POLICY_TYPE_ORDER.indexOf(b.key as (typeof POLICY_TYPE_ORDER)[number]);
        if (ia !== -1 && ib !== -1) return ia - ib;
        if (ia !== -1) return -1;
        if (ib !== -1) return 1;
        return collator.compare(a.label, b.label);
      });
  }, [collator, personFilteredPolicies, selectedPolicyType, statusFilteredPolicies, t]);

  const hasActiveFilters = selectedPersonId !== null || selectedPolicyType !== null;
  const clearFilters = () => {
    setSelectedPersonId(null);
    setSelectedPolicyType(null);
  };
  const amountMonoClass = maskAmounts ? "mono-num amount-masked" : "mono-num";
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

  // Inline drafts for policy cash values, coverages, beneficiaries
  const [cashValueDrafts, setCashValueDrafts] = useState<Record<number, string>>(() =>
    buildPolicyCashValueDrafts(policies, reportingScale),
  );
  const [coverageDrafts, setCoverageDrafts] = useState<Record<number, CoverageDraft[]>>(() =>
    buildPolicyCoverageDrafts(policies, reportingScale),
  );
  const [beneficiaryDrafts, setBeneficiaryDrafts] = useState<
    Record<number, BeneficiaryDraftRow[]>
  >(() => buildPolicyBeneficiaryDrafts(policies));
  const [busyPolicyId, setBusyPolicyId] = useState<number | null>(null);

  const prevPoliciesRef = useRef({ policies, reportingScale });

  // Policy Create/Edit form state
  const [editingPolicyId, setEditingPolicyId] = useState<number | null>(null);
  const [policyEditFocusSeq, setPolicyEditFocusSeq] = useState(0);
  const [editingPolicyVersion, setEditingPolicyVersion] = useState(1);
  const [polType, setPolType] = useState("home");
  const [polCarrier, setPolCarrier] = useState("");
  const [polNumber, setPolNumber] = useState("");
  const [polClearNumber, setPolClearNumber] = useState(false);
  const polSecretLoadGen = useRef(0);
  const polClearNumberRef = useRef(false);
  polClearNumberRef.current = polClearNumber;
  const [polLast4, setPolLast4] = useState("");
  const [polOwnerId, setPolOwnerId] = useState<number>(activePeople[0]?.id ?? 0);
  const [polTermStart, setPolTermStart] = useState("");
  const [polTermEnd, setPolTermEnd] = useState("");
  const [polRenewal, setPolRenewal] = useState("");
  const [polPremium, setPolPremium] = useState("");
  const [polCadence, setPolCadence] = useState("annual");
  const [polNextPremium, setPolNextPremium] = useState("");
  const [polAutopay, setPolAutopay] = useState(false);
  const [polPayFromId, setPolPayFromId] = useState("");
  const [polNoAutopayWarn, setPolNoAutopayWarn] = useState(false);
  const [polAgentName, setPolAgentName] = useState("");
  const [polAgentEmail, setPolAgentEmail] = useState("");
  const [polAgentPhone, setPolAgentPhone] = useState("");
  const [polAgentCompany, setPolAgentCompany] = useState("");
  const [polLoginUrl, setPolLoginUrl] = useState("");
  const [polLoginUser, setPolLoginUser] = useState("");
  const [polLinkedPropId, setPolLinkedPropId] = useState("");
  const [polLinkedVehIds, setPolLinkedVehIds] = useState<number[]>([]);
  const [polDeathBenefit, setPolDeathBenefit] = useState("");
  const [polCashBucket, setPolCashBucket] = useState("retirement");
  const [polCashCountsNw, setPolCashCountsNw] = useState(false);
  const [polBusiness, setPolBusiness] = useState(false);
  const [polBusinessTouched, setPolBusinessTouched] = useState(false);
  const [polNotes, setPolNotes] = useState("");
  const [polFormBusy, setPolFormBusy] = useState(false);
  const [userPolicyFormExpanded, setUserPolicyFormExpanded] = useState<boolean | null>(null);
  const mountedRef = useRef(true);
  const lockEpochRef = useRef(lockEpoch);
  lockEpochRef.current = lockEpoch;
  const busyPolicyBeneficiaryIdsRef = useRef<Set<number>>(new Set());

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // Synchronously reset transient filters and form inputs when lockEpoch increments
  // so no partial secret/input or open edit form lingers across locks.
  const [seenLockEpoch, setSeenLockEpoch] = useState(lockEpoch);
  if (lockEpoch !== seenLockEpoch) {
    setSeenLockEpoch(lockEpoch);
    busyPolicyBeneficiaryIdsRef.current.clear();
    setBusyPolicyId(null);
    setLocalPersonId(null);
    setSelectedPolicyType(null);
    setBanner(null);
    setEditingPolicyId(null);
    setPolicyEditFocusSeq(0);
    setEditingPolicyVersion(1);
    setPolType("home");
    setPolCarrier("");
    setPolNumber("");
    setPolClearNumber(false);
    setPolLast4("");
    setPolTermStart("");
    setPolTermEnd("");
    setPolRenewal("");
    setPolPremium("");
    setPolCadence("annual");
    setPolNextPremium("");
    setPolAutopay(false);
    setPolPayFromId("");
    setPolNoAutopayWarn(false);
    setPolAgentName("");
    setPolAgentEmail("");
    setPolAgentPhone("");
    setPolAgentCompany("");
    setPolLoginUrl("");
    setPolLoginUser("");
    setPolLinkedPropId("");
    setPolLinkedVehIds([]);
    setPolDeathBenefit("");
    setPolCashBucket("retirement");
    setPolCashCountsNw(false);
    setPolBusinessTouched(false);
    setPolBusiness(false);
    setPolNotes("");
    setUserPolicyFormExpanded(null);
  }

  const isPolicyFormExpanded =
    editingPolicyId !== null
      ? true
      : userPolicyFormExpanded !== null
        ? userPolicyFormExpanded
        : policies.length === 0;

  useEffect(() => {
    if (activePeople.length > 0 && !activePeople.some((p) => p.id === polOwnerId)) {
      setPolOwnerId(activePeople[0]!.id);
    }
  }, [activePeople, polOwnerId]);

  useEffect(() => {
    if (editingPolicyId === null && !polBusinessTouched) {
      const owner = activePeople.find((p) => p.id === polOwnerId);
      setPolBusiness(owner?.kind === "entity");
    }
  }, [editingPolicyId, polBusinessTouched, polOwnerId, activePeople]);

  useEffect(() => {
    if (
      prevPoliciesRef.current.policies === policies &&
      prevPoliciesRef.current.reportingScale === reportingScale
    ) {
      return;
    }
    prevPoliciesRef.current = { policies, reportingScale };
    setCashValueDrafts((prev) => buildPolicyCashValueDrafts(policies, reportingScale, prev));
    setCoverageDrafts((prev) => buildPolicyCoverageDrafts(policies, reportingScale, prev));
    setBeneficiaryDrafts((prev) => buildPolicyBeneficiaryDrafts(policies, prev));
  }, [policies, reportingScale]);

  const parseOptionalMoney = (raw: string): string | null =>
    parseOptionalMoneyMinor(raw, reportingScale, locale);

  const loadStoredPolicyNumber = (policy: PolicyRowDto) => {
    const stored = (policy.policy_number ?? "").trim();
    beginEditorSecretLoad(
      client,
      !stored && policy.has_policy_number
        ? [{ entity: "policy", id: policy.id, field: "policy_number" }]
        : [],
      {
        generation: polSecretLoadGen,
        epoch: lockEpochRef,
        onLocked: onLockedError,
        apply: (values) => {
          const number = values.policy_number;
          if (!number) return;
          setPolNumber((prev) => (prev === "" && !polClearNumberRef.current ? number : prev));
        },
      },
    );
  };

  const resetPolicyForm = () => {
    polSecretLoadGen.current += 1;
    setEditingPolicyId(null);
    setEditingPolicyVersion(1);
    setPolType("home");
    setPolCarrier("");
    setPolNumber("");
    setPolClearNumber(false);
    setPolLast4("");
    setPolTermStart("");
    setPolTermEnd("");
    setPolRenewal("");
    setPolPremium("");
    setPolCadence("annual");
    setPolNextPremium("");
    setPolAutopay(false);
    setPolPayFromId("");
    setPolNoAutopayWarn(false);
    setPolAgentName("");
    setPolAgentEmail("");
    setPolAgentPhone("");
    setPolAgentCompany("");
    setPolLoginUrl("");
    setPolLoginUser("");
    setPolLinkedPropId("");
    setPolLinkedVehIds([]);
    setPolDeathBenefit("");
    setPolCashBucket("retirement");
    setPolCashCountsNw(false);
    setPolBusinessTouched(false);
    setPolBusiness(false);
    setPolNotes("");
  };

  const handlePolicyFormExpandedChange = (next: boolean) => {
    if (!next && editingPolicyId !== null) {
      resetPolicyForm();
    }
    setUserPolicyFormExpanded(next);
  };

  const startEditPolicy = (p: PolicyRowDto) => {
    setEditingPolicyId(p.id);
    setPolicyEditFocusSeq((seq) => seq + 1);
    setEditingPolicyVersion(p.version);
    setPolType(p.policy_type);
    setPolCarrier(p.carrier_name);
    setPolNumber(p.policy_number ?? "");
    setPolClearNumber(false);
    polClearNumberRef.current = false;
    loadStoredPolicyNumber(p);
    setPolLast4(p.last4 ?? "");
    setPolOwnerId(p.owner_ids[0] ?? activePeople[0]?.id ?? 0);
    setPolTermStart(p.term_start ?? "");
    setPolTermEnd(p.term_end ?? "");
    setPolRenewal(p.renewal_date ?? "");
    setPolPremium(minorUnitsToEditableString(p.premium_amount_minor, reportingScale));
    setPolCadence(p.premium_cadence ?? "annual");
    setPolNextPremium(p.next_premium_on ?? "");
    setPolAutopay(p.autopay);
    setPolPayFromId(p.pay_from_account_id != null ? String(p.pay_from_account_id) : "");
    setPolNoAutopayWarn(p.no_autopay_warning);
    setPolAgentName(p.agent_name ?? "");
    setPolAgentEmail(p.agent_email ?? "");
    setPolAgentPhone(p.agent_phone ?? "");
    setPolAgentCompany(p.agent_company ?? "");
    setPolLoginUrl(p.login_url ?? "");
    setPolLoginUser(p.login_username ?? "");
    setPolLinkedPropId(p.linked_property_id != null ? String(p.linked_property_id) : "");
    setPolLinkedVehIds([...p.linked_vehicle_ids]);
    setPolDeathBenefit(minorUnitsToEditableString(p.death_benefit_minor, reportingScale));
    setPolCashBucket(p.cash_value_bucket || "retirement");
    setPolCashCountsNw(p.cash_value_counts_toward_net_worth);
    setPolBusiness(p.business);
    setPolBusinessTouched(true);
    setPolNotes(p.notes ?? "");
    setUserPolicyFormExpanded(true);
  };

  const handleSubmitPolicy = async (e: FormEvent) => {
    e.preventDefault();
    if (!polType.trim() || !polCarrier.trim() || !polOwnerId) return;
    setPolFormBusy(true);
    setBanner(null);
    try {
      const premMinor = parseOptionalMoney(polPremium);
      const deathMinor = parseOptionalMoney(polDeathBenefit);
      const common = {
        policy_type: polType.trim(),
        carrier_name: polCarrier.trim(),
        policy_number: polNumber.trim() || null,
        last4: polLast4.trim() || null,
        primary_owner_id: polOwnerId,
        additional_owner_ids: [],
        term_start: polTermStart.trim() || null,
        term_end: polTermEnd.trim() || null,
        renewal_date: polRenewal.trim() || null,
        premium_amount_minor: premMinor,
        premium_cadence: premMinor ? polCadence || null : null,
        next_premium_on: polNextPremium.trim() || null,
        autopay: polAutopay,
        pay_from_account_id: polPayFromId ? Number(polPayFromId) : null,
        agent_name: polAgentName.trim() || null,
        agent_email: polAgentEmail.trim() || null,
        agent_phone: polAgentPhone.trim() || null,
        agent_company: polAgentCompany.trim() || null,
        login_url: polLoginUrl.trim() || null,
        login_username: polLoginUser.trim() || null,
        linked_property_id: polLinkedPropId ? Number(polLinkedPropId) : null,
        linked_vehicle_ids: polLinkedVehIds,
        death_benefit_minor: deathMinor,
        cash_value_bucket: polCashBucket || "retirement",
        cash_value_counts_toward_net_worth: polCashCountsNw,
        no_autopay_warning: polNoAutopayWarn,
        business: polBusiness,
        notes: polNotes.trim() || null,
      };

      const startEpoch = lockEpochRef.current;
      if (editingPolicyId !== null) {
        const updated = await client.updatePolicy({
          id: editingPolicyId,
          expected_version: editingPolicyVersion,
          clear_policy_number: polClearNumber,
          ...common,
        });
        if (!mountedRef.current || lockEpochRef.current !== startEpoch) return;
        pushToast({ kind: "success", text: t("iv-policy-updated", { name: updated.carrier_name }) });
      } else {
        const created = await client.createPolicy(common);
        if (!mountedRef.current || lockEpochRef.current !== startEpoch) return;
        pushToast({ kind: "success", text: t("iv-policy-created", { name: created.carrier_name }) });
      }
      resetPolicyForm();
      setUserPolicyFormExpanded(false);
      await onDataUpdated();
    } catch (err) {
      if (mountedRef.current) handleError(err);
    } finally {
      if (mountedRef.current) setPolFormBusy(false);
    }
  };

  const handleUpdatePolicyInline = async (
    row: PolicyRowDto,
    patch: {
      premium_amount_minor?: MinorUnitsString | null;
      term_start?: string | null;
      term_end?: string | null;
      login_url?: string | null;
      premium_cadence?: string | null;
      notes?: string | null;
    },
  ) => {
    try {
      const [primaryOwnerId, ...additionalOwnerIds] = row.owner_ids;
      if (primaryOwnerId === undefined) {
        throw new IpcClientError("invalid_constraint");
      }
      await client.updatePolicy({
        id: row.id,
        expected_version: row.version,
        policy_type: row.policy_type,
        carrier_name: row.carrier_name,
        policy_number: null,
        clear_policy_number: false,
        last4: row.last4 ?? null,
        primary_owner_id: primaryOwnerId,
        additional_owner_ids: additionalOwnerIds,
        term_start: patch.term_start !== undefined ? patch.term_start : (row.term_start ?? null),
        term_end: patch.term_end !== undefined ? patch.term_end : (row.term_end ?? null),
        renewal_date: row.renewal_date ?? null,
        premium_amount_minor: patch.premium_amount_minor !== undefined
          ? patch.premium_amount_minor : (row.premium_amount_minor ?? null),
        premium_cadence: patch.premium_cadence !== undefined
          ? patch.premium_cadence : (row.premium_cadence ?? null),
        next_premium_on: row.next_premium_on ?? null,
        autopay: row.autopay,
        pay_from_account_id: row.pay_from_account_id ?? null,
        agent_name: row.agent_name ?? null,
        agent_email: row.agent_email ?? null,
        agent_phone: row.agent_phone ?? null,
        agent_company: row.agent_company ?? null,
        login_url: patch.login_url !== undefined ? patch.login_url : (row.login_url ?? null),
        login_username: row.login_username ?? null,
        linked_property_id: row.linked_property_id ?? null,
        linked_vehicle_ids: row.linked_vehicle_ids,
        death_benefit_minor: row.death_benefit_minor ?? null,
        cash_value_bucket: row.cash_value_bucket,
        cash_value_counts_toward_net_worth: row.cash_value_counts_toward_net_worth,
        no_autopay_warning: row.no_autopay_warning,
        business: row.business,
        notes: patch.notes !== undefined ? patch.notes : (row.notes ?? null),
      });
      await onDataUpdated();
    } catch (err) {
      if (normalizeIpcError(err).code === "locked") {
        onLockedError();
        return false;
      }
      throw err;
    }
  };

  const handleSaveCashValue = async (p: PolicyRowDto) => {
    const startEpoch = lockEpochRef.current;
    setBusyPolicyId(p.id);
    setBanner(null);
    try {
      const amountMinor = parseOptionalMoney(cashValueDrafts[p.id] ?? "");
      await client.savePolicyCashValue({
        policy_id: p.id,
        expected_version: p.version,
        amount_minor: amountMinor,
        as_of: today,
      });
      if (!mountedRef.current || lockEpochRef.current !== startEpoch) return;
      setCashValueDrafts((prev) => {
        const next = { ...prev };
        delete next[p.id];
        return next;
      });
      pushToast({ kind: "success", text: t("iv-policy-cash-value-saved", { name: p.carrier_name }) });
      await onDataUpdated();
    } catch (err) {
      if (mountedRef.current && lockEpochRef.current === startEpoch) handleError(err);
    } finally {
      if (mountedRef.current && lockEpochRef.current === startEpoch) setBusyPolicyId(null);
    }
  };

  const handleSaveCoverages = async (p: PolicyRowDto) => {
    const startEpoch = lockEpochRef.current;
    const rows = coverageDrafts[p.id] ?? [];
    setBusyPolicyId(p.id);
    setBanner(null);
    try {
      const coverages = [];
      for (const c of rows) {
        if (!c.name.trim()) continue;
        coverages.push({
          name: c.name.trim(),
          limit_amount_minor: parseOptionalMoney(c.limit),
          deductible_amount_minor: parseOptionalMoney(c.deductible),
          premium_allocation_minor: parseOptionalMoney(c.alloc),
          vehicle_id: c.vehicle_id ? Number(c.vehicle_id) : null,
        });
      }
      await client.setPolicyCoverages({ policy_id: p.id, coverages });
      if (!mountedRef.current || lockEpochRef.current !== startEpoch) return;
      setCoverageDrafts((prev) => {
        const next = { ...prev };
        delete next[p.id];
        return next;
      });
      pushToast({ kind: "success", text: t("iv-policy-coverage-saved", { name: p.carrier_name }) });
      await onDataUpdated();
    } catch (err) {
      if (mountedRef.current && lockEpochRef.current === startEpoch) handleError(err);
    } finally {
      if (mountedRef.current && lockEpochRef.current === startEpoch) setBusyPolicyId(null);
    }
  };

  const handleSavePolicyBeneficiaries = async (p: PolicyRowDto) => {
    if (busyPolicyBeneficiaryIdsRef.current.has(p.id) || busyPolicyId === p.id) {
      return;
    }
    const rows = beneficiaryDrafts[p.id] ?? [];
    const parsed = [];
    for (const b of rows) {
      const bps = parsePercentToBps(b.percent);
      if (bps !== null && Number.isNaN(bps)) {
        setBanner({ kind: "error", text: formatError("invalid_constraint") });
        return;
      }
      parsed.push({ person_id: b.person_id, percent_bps: bps });
    }
    const epochAtStart = lockEpochRef.current;
    busyPolicyBeneficiaryIdsRef.current.add(p.id);
    setBusyPolicyId(p.id);
    setBanner(null);
    try {
      await client.setPolicyBeneficiaries({ policy_id: p.id, beneficiaries: parsed });
      if (!mountedRef.current || lockEpochRef.current !== epochAtStart) {
        return;
      }
      setBeneficiaryDrafts((prev) => {
        const next = { ...prev };
        delete next[p.id];
        return next;
      });
      setBanner({
        kind: "success",
        text: t("ret-beneficiaries-saved", { name: p.carrier_name }),
      });
      await onDataUpdated();
    } catch (err) {
      if (mountedRef.current && lockEpochRef.current === epochAtStart) {
        handleError(err);
      }
    } finally {
      if (mountedRef.current && lockEpochRef.current === epochAtStart) {
        busyPolicyBeneficiaryIdsRef.current.delete(p.id);
        setBusyPolicyId((current) => (current === p.id ? null : current));
      }
    }
  };

  const handleDeletePolicy = async (id: number) => {
    if (deletingPolicyIdsRef.current.has(id)) return;
    const startEpoch = lockEpochRef.current;
    const target = policies.find((p) => p.id === id);
    deletingPolicyIdsRef.current.add(id);
    try {
      if (
        !(await confirm({
          message: target
            ? t("confirm-delete-named-prompt", { name: target.carrier_name })
            : t("confirm-delete-prompt"),
          confirmBeforeDelete,
        }))
      ) {
        return;
      }
      if (!mountedRef.current || lockEpochRef.current !== startEpoch) return;
      setBanner(null);
      try {
        await client.deletePolicy(id);
        if (!mountedRef.current || lockEpochRef.current !== startEpoch) return;
        if (editingPolicyId === id) resetPolicyForm();
        pushToast({ kind: "success", text: t("iv-policy-deleted") });
        await onDataUpdated();
      } catch (err) {
        if (mountedRef.current && lockEpochRef.current === startEpoch) {
          handleError(err);
        }
      }
    } finally {
      deletingPolicyIdsRef.current.delete(id);
    }
  };

  const selectedPersonName = activePeople.find((person) => person.id === selectedPersonId)?.preferred_name;
  const statusLabel = t(policiesStatusFilter === "all" ? "status-filter-all"
    : policiesStatusFilter === "open" ? "status-filter-active" : "status-filter-inactive");

  useReportGlobalPersonCounts(statusFilteredPolicies.length, policyCountsByPerson);

  const policyForm = (
    <aside className="quotes-panel" data-testid="policy-form-panel">
            <CollapsibleFormCard
              title={
                editingPolicyId !== null ? t("iv-policy-edit-title") : t("iv-policy-add-title")
              }
              toggleLabel={
                isPolicyFormExpanded ? t("ins-form-toggle-hide") : t("ins-form-toggle-add")
              }
              badgeText={editingPolicyId !== null ? t("collapsible-editing-badge") : undefined}
              expanded={isPolicyFormExpanded}
              onExpandedChange={handlePolicyFormExpandedChange}
              testId="policy-form-card"
              toggleTestId="policy-form-toggle"
              lockEpoch={lockEpoch}
              autoFocusFirstInput={true}
              focusRequestKey={editingPolicyId !== null ? policyEditFocusSeq : 0}
            >
              {activePeople.length === 0 ? (
                <div className="field-hint">{t("dialog-account-need-person")}</div>
              ) : (
                <LedgerWriteForm className="form-grid" onSubmit={(e) => void handleSubmitPolicy(e)}>
                  <div className="form-grid-2">
                    <label className="field">
                      <span className="field-label">{t("iv-policy-type")}</span>
                      <input
                        type="text"
                        required
                        list="seeded-policy-types"
                        aria-label={t("iv-policy-type")}
                        value={polType}
                        onChange={(e) => setPolType(e.target.value)}
                      />
                      <datalist id="seeded-policy-types">
                        {SEEDED_POLICY_TYPES.map((pt) => (
                          <option key={pt} value={pt} />
                        ))}
                      </datalist>
                    </label>
                    <label className="field">
                      <span className="field-label">{t("iv-policy-carrier")}</span>
                      <input
                        type="text"
                        required
                        aria-label={t("iv-policy-carrier")}
                        value={polCarrier}
                        onChange={(e) => setPolCarrier(e.target.value)}
                      />
                    </label>
                  </div>

                  <div className="form-grid-2">
                    <label className="field">
                      <span className="field-label">{t("dialog-account-primary-owner")}</span>
                      <select
                        aria-label={t("dialog-account-primary-owner")}
                        value={polOwnerId}
                        onChange={(e) => setPolOwnerId(Number(e.target.value))}
                      >
                        {activePeople.map((per) => (
                          <option key={per.id} value={per.id}>
                            {per.preferred_name}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="field">
                      <span className="field-label">{t("col-last4")}</span>
                      <input
                        type="text"
                        maxLength={8}
                        aria-label={t("col-last4")}
                        value={polLast4}
                        onChange={(e) => setPolLast4(e.target.value)}
                      />
                    </label>
                  </div>

                  <div className="field">
                    <label className="field-label" htmlFor="iv-policy-number-input">
                      {t("iv-policy-number-input")}
                    </label>
                    <PasswordInput
                      id="iv-policy-number-input"
                      showCapsLock={false}
                      inputClassName="mono-num"
                      autoComplete="off"
                      ariaLabel={t("iv-policy-number-input")}
                      disabled={polFormBusy}
                      lockEpoch={lockEpoch}
                      value={polNumber}
                      onChange={(next) => {
                        setPolNumber(next);
                        polClearNumberRef.current = false;
                        setPolClearNumber(false);
                      }}
                    />
                  </div>

                  <div className="form-grid-2">
                    <label className="field">
                      <span className="field-label">{t("iv-policy-premium")}</span>
                      <input
                        type="text"
                        className="mono-num"
                        aria-label={t("iv-policy-premium")}
                        value={polPremium}
                        onChange={(e) => setPolPremium(e.target.value)}
                      />
                    </label>
                    <label className="field">
                      <span className="field-label">{t("iv-policy-cadence")}</span>
                      <select
                        aria-label={t("iv-policy-cadence")}
                        value={polCadence}
                        onChange={(e) => setPolCadence(e.target.value)}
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
                    <div className="field">
                      <label className="field-label" htmlFor="iv-pol-term-start">{t("iv-policy-term-start")}</label>
                      <DateInputWithToday
                        id="iv-pol-term-start"
                        today={today}
                        disabled={polFormBusy}
                        ariaLabel={t("iv-policy-term-start")}
                        value={polTermStart}
                        onChange={setPolTermStart}
                      />
                    </div>
                    <div className="field">
                      <label className="field-label" htmlFor="iv-pol-term-end">{t("iv-policy-term-end")}</label>
                      <DateInputWithToday
                        id="iv-pol-term-end"
                        today={today}
                        disabled={polFormBusy}
                        ariaLabel={t("iv-policy-term-end")}
                        value={polTermEnd}
                        onChange={setPolTermEnd}
                      />
                    </div>
                  </div>

                  <div className="form-grid-2">
                    <div className="field">
                      <label className="field-label" htmlFor="iv-pol-renewal">{t("iv-policy-renewal")}</label>
                      <DateInputWithToday
                        id="iv-pol-renewal"
                        today={today}
                        disabled={polFormBusy}
                        ariaLabel={t("iv-policy-renewal")}
                        value={polRenewal}
                        onChange={setPolRenewal}
                      />
                    </div>
                    <div className="field">
                      <label className="field-label" htmlFor="iv-pol-next-premium">{t("iv-policy-next-premium")}</label>
                      <DateInputWithToday
                        id="iv-pol-next-premium"
                        today={today}
                        disabled={polFormBusy}
                        ariaLabel={t("iv-policy-next-premium")}
                        value={polNextPremium}
                        onChange={setPolNextPremium}
                      />
                    </div>
                  </div>

                  <div className="form-grid-2">
                    <label className="field">
                      <span className="field-label">{t("iv-policy-death-benefit")}</span>
                      <input
                        type="text"
                        className="mono-num"
                        aria-label={t("iv-policy-death-benefit")}
                        value={polDeathBenefit}
                        onChange={(e) => setPolDeathBenefit(e.target.value)}
                      />
                    </label>
                    <label className="field">
                      <span className="field-label">{t("iv-policy-linked-property")}</span>
                      <select
                        aria-label={t("iv-policy-linked-property")}
                        value={polLinkedPropId}
                        onChange={(e) => setPolLinkedPropId(e.target.value)}
                      >
                        <option value="">{t("lp-loan-linked-none")}</option>
                        {properties.map((prop) => (
                          <option key={prop.id} value={String(prop.id)}>
                            {prop.nickname}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>

                  {accounts.length > 0 && (
                    <label className="field">
                      <span className="field-label">{t("iv-policy-pay-from")}</span>
                      <select
                        aria-label={t("iv-policy-pay-from")}
                        value={polPayFromId}
                        onChange={(e) => setPolPayFromId(e.target.value)}
                      >
                        <option value="">{t("lp-loan-linked-none")}</option>
                        {accounts.map((a) => (
                          <option key={a.id} value={String(a.id)}>
                            {a.name}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}

                  <label className="checkbox-field checkbox-field--center">
                    <input
                      type="checkbox"
                      checked={polAutopay}
                      onChange={(e) => setPolAutopay(e.target.checked)}
                    />
                    <span>{t("iv-policy-autopay")}</span>
                  </label>

                  <label className="checkbox-field checkbox-field--center">
                    <input
                      type="checkbox"
                      checked={polNoAutopayWarn}
                      onChange={(e) => setPolNoAutopayWarn(e.target.checked)}
                    />
                    <span>{t("iv-policy-no-autopay-warning")}</span>
                  </label>

                  <label className="checkbox-field checkbox-field--center">
                    <input
                      type="checkbox"
                      checked={polCashCountsNw}
                      onChange={(e) => setPolCashCountsNw(e.target.checked)}
                    />
                    <span>{t("iv-policy-cash-value-counts")}</span>
                  </label>

                  <label className="checkbox-field checkbox-field--center">
                    <input
                      type="checkbox"
                      checked={polBusiness}
                      onChange={(e) => {
                        setPolBusinessTouched(true);
                        setPolBusiness(e.target.checked);
                      }}
                    />
                    <span>{t("dialog-account-business")}</span>
                  </label>

                  <div className="btn-row">
                    {editingPolicyId !== null && (
                      <button
                        type="button"
                        className="btn-sm btn-subtle"
                        disabled={polFormBusy}
                        onClick={() => {
                          resetPolicyForm();
                          if (policies.length > 0) {
                            setUserPolicyFormExpanded(false);
                          }
                        }}
                      >
                        {t("dialog-cancel")}
                      </button>
                    )}
                    <button
                      type="submit"
                      className="btn-primary btn-sm"
                      disabled={polFormBusy || !polCarrier.trim()}
                      aria-busy={polFormBusy || undefined}
                    >
                      {t("dialog-save")}
                    </button>
                  </div>
                </LedgerWriteForm>
              )}
            </CollapsibleFormCard>
          </aside>
  );

  return (
    <section className="screen-shell screen-shell--fixed" data-testid="insurance-screen">
      <ScreenHeader
        collapsible
        compactSummary={
          <>
            <span className="tag-badge">{statusLabel}</span>
            {selectedPersonName && <span className="tag-badge">{selectedPersonName}</span>}
            <span className="tag-badge">{t("register-row-count", { count: displayedPolicies.length })}</span>
            <HeaderSummaryAmount
              label={t("ins-kpi-annual")}
              getMinor={() => computeInsuranceKpis(
                displayedPolicies, today, reportingCurrency, reportingScale,
              ).annualizedMinor?.toString() ?? null}
              currency={reportingCurrency}
              scale={reportingScale}
              maskAmounts={maskAmounts}
            />
          </>
        }
        title={t("iv-title")}
        subtitle={t("iv-subtitle")}
        actions={
          onChangeViewMode ? (
            <ViewModeToggle
              mode={viewMode}
              onChange={onChangeViewMode}
              testId="insurance-view-mode"
            />
          ) : undefined
        }
      />

      <StatusBanner banner={banner} onDismiss={() => setBanner(null)} testId="iv-banner" />

      <CollapsibleHeaderSection>
        <InsuranceKpiStrip
          policies={displayedPolicies}
          today={today}
          reportingCurrency={reportingCurrency}
          reportingScale={reportingScale}
          maskAmounts={maskAmounts}
        />

        <div className="screen-filter-bar">
          <StatusFilterBar
            value={policiesStatusFilter}
            onChange={setPoliciesStatusFilter}
            openLabel={t("status-filter-active")}
            closedLabel={t("status-filter-inactive")}
            allLabel={t("status-filter-all")}
            ariaLabel={t("status-filter-policies-aria")}
            counts={policyStatusCounts}
            testId="policies-status-filter"
          />
          <span className="tag-badge" data-testid="policies-row-count">
            {t("register-row-count", { count: displayedPolicies.length })}
          </span>
        </div>

        {policies.length > 0 && (
          <div className="screen-filter-bar" data-testid="ins-filters-bar">
            {!globalPersonFilter?.hideLocalPersonFilter && activePeople.length > 0 && (
              <PersonFilterBar
                people={activePeople}
                selectedPersonId={selectedPersonId}
                allLabel={t("ins-person-filter-all")}
                ariaLabel={t("ins-person-filter-aria")}
                onSelectPerson={setSelectedPersonId}
                toggleOffOnReselect
                testId="ins-person-filter"
                totalCount={statusFilteredPolicies.length}
                countsByPersonId={policyCountsByPerson}
              />
            )}
            {policyTypeOptions.length > 0 && (
              <FilterPillBar
                ariaLabel={t("ins-type-filter-aria")}
                testId="ins-type-filter"
                value={selectedPolicyType ?? "__all__"}
                toggleOffValue="__all__"
                onChange={(next) => setSelectedPolicyType(next === "__all__" ? null : next)}
                options={[
                  {
                    id: "__all__",
                    label: t("ins-type-filter-all"),
                    count: personFilteredPolicies.length,
                    testId: "ins-type-pill-all",
                  },
                  ...policyTypeOptions.map((opt) => ({
                    id: opt.key,
                    label: opt.label,
                    count: opt.count,
                    testId: `ins-type-pill-${opt.key}`,
                    dimWhenZero: true,
                  })),
                ]}
                showingCount={hasActiveFilters ? displayedPolicies.length : undefined}
                totalCount={hasActiveFilters ? statusFilteredPolicies.length : undefined}
                hasActiveFilters={hasActiveFilters}
                onClearFilters={clearFilters}
                clearLabel={t("ins-clear-filters")}
              />
            )}
          </div>
        )}
      </CollapsibleHeaderSection>

      {viewMode === "spreadsheet" ? (
        <div className={isPolicyFormExpanded ? "investments-layout"
          : "investments-layout investments-layout--form-collapsed"}>
          <div className="nw-scroll" data-testid="insurance-spreadsheet-wrap">
          <InsuranceSpreadsheet
            rows={displayedPolicies}
            vehicles={vehicles}
            today={today}
            reportingCurrency={reportingCurrency}
            reportingScale={reportingScale}
            maskAmounts={maskAmounts}
            lockEpoch={lockEpoch}
            enterAdvancesRow={enterAdvancesRow}
            emptyMessage={
              policies.length === 0 ? t("iv-policies-empty")
                : hasActiveFilters ? t("ins-filter-empty") : undefined
            }
            emptyAction={
              policies.length > 0 && hasActiveFilters ? (
                <button
                  type="button"
                  className="btn-sm"
                  data-testid="ins-clear-filters-btn"
                  onClick={clearFilters}
                >
                  {t("ins-clear-filters")}
                </button>
              ) : undefined
            }
            onUpdatePolicyInline={handleUpdatePolicyInline}
            onOpenLogin={handleOpenLogin}
            onEditPolicy={startEditPolicy}
            onDeletePolicy={handleDeletePolicy}
          />
          </div>
          {policyForm}
        </div>
      ) : (
        <div
          className={
            isPolicyFormExpanded
              ? "investments-layout"
              : "investments-layout investments-layout--form-collapsed"
          }
        >
          {/* Policies list */}
          <section className="investments-list" aria-label={t("iv-tab-policies")} data-testid="policies-list">
            {displayedPolicies.length === 0 ? (
              policies.length > 0 && hasActiveFilters ? (
                <EmptyState
                  compact={true}
                  variant="filtered"
                  testId="ins-filtered-empty"
                  message={t("ins-filter-empty")}
                  actionLabel={t("ins-clear-filters")}
                  onAction={clearFilters}
                  actionTestId="ins-clear-filters-btn"
                />
              ) : (
                <EmptyState
                  variant={policiesStatusFilter === "closed" ? "filtered" : "default"}
                  message={
                    policiesStatusFilter === "closed"
                      ? t("status-filter-empty-inactive-policies")
                      : t("iv-policies-empty")
                  }
                  actionLabel={
                    policiesStatusFilter === "closed" ? t("sub-filter-show-all") : undefined
                  }
                  onAction={
                    policiesStatusFilter === "closed"
                      ? () => setPoliciesStatusFilter("all")
                      : undefined
                  }
                />
              )
            ) : (
              displayedPolicies.map((p) => {
                const isInactive = isPolicyInactive(p.term_end, today);
                const accentColor = ownerAccentColor(p.is_joint, p.primary_owner_color);
                const cardStyle = { "--row-owner-accent": accentColor } as CSSProperties;
                const policySecretReq = {
                  entity: "policy" as const,
                  id: p.id,
                  field: "policy_number",
                };
                const isBusy = busyPolicyId === p.id;
                const covDrafts = coverageDrafts[p.id] ?? [];
                const benDrafts = beneficiaryDrafts[p.id] ?? [];
                const covTotals = computePolicyCoverageTotals(p);

                return (
                  <article
                    key={p.id}
                    className={isInactive ? "inv-card inv-card--closed" : "inv-card"}
                    style={cardStyle}
                    data-testid={`policy-row-${p.id}`}
                    data-search-record={`policy:${p.id}`}
                    onContextMenu={(e) => {
                      const entries: ContextMenuEntry[] = [
                        {
                          id: "edit",
                          requiresWrite: true,
                          label: t("ctx-edit"),
                          onSelect: () => startEditPolicy(p),
                        },
                      ];
                      if (p.login_url) {
                        const url = p.login_url;
                        entries.push({
                          id: "open-login",
                          label: t("ctx-open-login"),
                          onSelect: () => handleOpenLogin(url),
                        });
                      }
                      entries.push({
                        id: "copy",
                        label: t("ctx-copy"),
                        onSelect: () => {
                          void copyPlainText(
                            maskAmounts
                              ? `${p.carrier_name} (${p.policy_type})`
                              : `${p.carrier_name} (${p.policy_type}): ${formatMoney(p.premium_amount_minor, reportingCurrency, reportingScale)}`,
                          );
                        },
                      });
                      entries.push({ id: "div-del", kind: "divider" });
                      entries.push({
                        id: "delete",
                        requiresWrite: true,
                        label: t("ctx-delete"),
                        danger: true,
                        disabled: isBusy,
                        onSelect: () => handleDeletePolicy(p.id),
                      });
                      openContextMenu(e, entries);
                    }}
                  >
                    <div className="inv-card-header">
                      <div className="review-card-title-row">
                        {!p.is_joint && p.primary_owner_color && (
                          <span
                            className="owner-dot"
                            style={{ background: p.primary_owner_color }}
                            aria-hidden="true"
                          />
                        )}
                        <strong>{p.carrier_name}</strong>
                        <span className="tag-badge">{p.policy_type}</span>
                        {isInactive && (
                          <ClosedBadge
                            closedOn={p.term_end}
                            testId={`policy-inactive-badge-${p.id}`}
                            label={
                              p.term_end
                                ? t("badge-inactive-ended", { date: formatDate(p.term_end) })
                                : t("status-filter-inactive")
                            }
                          />
                        )}
                        {p.is_joint && (
                          <span className="tag-badge tag-badge--joint">{t("badge-joint")}</span>
                        )}
                        {!isInactive && !p.autopay && (
                          <span
                            className="badge badge--aging"
                            data-testid={`ins-manual-pay-badge-${p.id}`}
                            title={t("ins-manual-pay-tooltip")}
                          >
                            {t("ins-manual-pay-badge")}
                          </span>
                        )}
                        {p.no_autopay_warning && (
                          <span
                            className="status-badge status-badge--stale"
                            data-testid={`policy-no-autopay-${p.id}`}
                          >
                            {t("iv-policy-no-autopay-badge")}
                          </span>
                        )}
                      </div>
                      <div className="btn-row">
                        {p.login_url && (
                          <button
                            type="button"
                            className="btn-sm btn-subtle"
                            onClick={() => void handleOpenLogin(p.login_url!)}
                          >
                            {t("register-open-login")}
                          </button>
                        )}
                        <LedgerWriteButton type="button" className="btn-sm" onClick={() => startEditPolicy(p)}>
                          {t("lp-prop-edit-btn")}
                        </LedgerWriteButton>
                        <LedgerWriteButton
                          type="button"
                          className="btn-sm btn-danger"
                          onClick={() => void handleDeletePolicy(p.id)}
                        >
                          {t("ret-benefits-delete")}
                        </LedgerWriteButton>
                      </div>
                    </div>

                    <div className="inv-amounts-row">
                      <div className="metric-item">
                        <span className="metric-label">{t("iv-policy-premium")}</span>
                        <MaskedMoneyValue
                          valueMinor={p.premium_amount_minor}
                          currency={reportingCurrency}
                          scale={reportingScale}
                          maskAmounts={maskAmounts}
                          className="text-strong"
                        />
                      </div>
                      <div className="metric-item" data-testid={`policy-renewal-${p.id}`}>
                        <span className="metric-label">{t("iv-policy-renewal")}</span>
                        <span className="loan-schedule-inline">
                          <span className="mono-num">{formatDate(p.renewal_date)}</span>
                          <InsuranceRenewalCountdownPill
                            renewalDate={p.renewal_date}
                            today={today}
                            inactive={isInactive}
                            testId={`policy-renewal-pill-${p.id}`}
                          />
                        </span>
                      </div>
                      <div className="metric-item" data-testid={`policy-next-premium-${p.id}`}>
                        <span className="metric-label">{t("iv-policy-next-premium")}</span>
                        <span className="mono-num">{formatDate(p.next_premium_on)}</span>
                      </div>
                      {covTotals.coverageLimitMinor !== null && (
                        <div className="metric-item" data-testid={`policy-coverage-limit-${p.id}`}>
                          <span className="metric-label">{t("iv-policy-coverage-limit")}</span>
                          <MaskedMoneyValue
                            valueMinor={covTotals.coverageLimitMinor.toString()}
                            currency={reportingCurrency}
                            scale={reportingScale}
                            maskAmounts={maskAmounts}
                            className="text-strong"
                          />
                        </div>
                      )}
                      {covTotals.maxDeductibleMinor !== null && (
                        <div className="metric-item" data-testid={`policy-deductible-${p.id}`}>
                          <span className="metric-label">{t("iv-policy-coverage-deductible")}</span>
                          <MaskedMoneyValue
                            valueMinor={covTotals.maxDeductibleMinor.toString()}
                            currency={reportingCurrency}
                            scale={reportingScale}
                            maskAmounts={maskAmounts}
                          />
                        </div>
                      )}
                      {p.death_benefit_minor && (
                        <div className="metric-item" data-testid={`policy-death-benefit-${p.id}`}>
                          <span className="metric-label">{t("iv-policy-death-benefit-note")}</span>
                          <MaskedMoneyValue
                            valueMinor={p.death_benefit_minor}
                            currency={reportingCurrency}
                            scale={reportingScale}
                            maskAmounts={maskAmounts}
                          />
                        </div>
                      )}
                      <div className="metric-item" data-testid={`policy-cash-value-${p.id}`}>
                        <span className="metric-label">
                          {t("iv-policy-cash-value")} ({localizeBucket(p.cash_value_bucket, t)})
                        </span>
                        <MaskedMoneyValue
                          valueMinor={p.cash_value_minor}
                          currency={reportingCurrency}
                          scale={reportingScale}
                          maskAmounts={maskAmounts}
                          className="text-strong"
                        />
                      </div>
                    </div>

                    {/* Secret Policy Number */}
                    <SecretFieldControl
                      layout="stacked"
                      borderedTop={true}
                      label={t("iv-policy-number")}
                      metaHint={p.last4 ? `(${t("col-last4")}: ${p.last4})` : undefined}
                      hasSecret={p.has_policy_number}
                      unmaskedValue={!maskAmounts ? (p.policy_number ?? null) : null}
                      maskedDisplay={
                        maskAmounts && p.last4?.trim() ? `••••${p.last4.trim()}` : undefined
                      }
                      isRevealed={secretActions.isRevealed(policySecretReq)}
                      revealedValue={secretActions.getValue(policySecretReq)}
                      emptyText={t("balance-unknown-dash")}
                      valueTestId={`policy-secret-${p.id}`}
                      revealBusy={secretActions.isRevealBusy(policySecretReq)}
                      copyBusy={secretActions.isCopyBusy(policySecretReq)}
                      copiedSecondsLeft={secretActions.copiedSecondsLeftFor(policySecretReq)}
                      revealedSecondsLeft={secretActions.revealedSecondsLeftFor(policySecretReq)}
                      onToggleReveal={() => void secretActions.toggleReveal(policySecretReq)}
                      onCopy={() => void secretActions.copySecret(policySecretReq)}
                    />

                    {/* Cash Value entry */}
                    <div className="inv-detail-editor">
                      <LedgerWriteInput
                        type="text"
                        inputMode="decimal"
                        className={amountMonoClass}
                        style={{ width: "160px" }}
                        aria-label={`${p.carrier_name} ${t("iv-policy-cash-value")}`}
                        placeholder={noPeekInput.isHidden(`pol-cv-${p.id}`) ? "••••" : undefined}
                        value={
                          noPeekInput.isHidden(`pol-cv-${p.id}`)
                            ? ""
                            : (cashValueDrafts[p.id] ?? "")
                        }
                        disabled={isBusy}
                        onChange={(e) => {
                          noPeekInput.markEdited(`pol-cv-${p.id}`);
                          setCashValueDrafts((prev) => ({ ...prev, [p.id]: e.target.value }));
                        }}
                      />
                      <LedgerWriteButton
                        type="button"
                        className="btn-primary btn-sm"
                        disabled={isBusy}
                        onClick={() => void handleSaveCashValue(p)}
                      >
                        {t("iv-policy-cash-value-save")}
                      </LedgerWriteButton>
                    </div>

                    {/* Coverages Editor */}
                    <div className="card-subsection">
                      <div className="secret-row">
                        <strong>{t("iv-policy-coverages-title")}</strong>
                        <div className="btn-row">
                          <LedgerWriteButton
                            type="button"
                            className="btn-sm"
                            disabled={isBusy}
                            onClick={() =>
                              setCoverageDrafts((prev) => ({
                                ...prev,
                                [p.id]: [
                                  ...(prev[p.id] ?? []),
                                  { name: "", limit: "", deductible: "", alloc: "", vehicle_id: "" },
                                ],
                              }))
                            }
                          >
                            {t("iv-policy-coverage-add")}
                          </LedgerWriteButton>
                          <LedgerWriteButton
                            type="button"
                            className="btn-primary btn-sm"
                            disabled={isBusy}
                            onClick={() => void handleSaveCoverages(p)}
                          >
                            {t("iv-policy-coverage-save")}
                          </LedgerWriteButton>
                        </div>
                      </div>
                      {covDrafts.length === 0 ? (
                        <div className="field-hint">{t("iv-policy-coverages-empty")}</div>
                      ) : (
                        covDrafts.map((c, idx) => (
                          <div key={idx} className="quotes-form-inline">
                            <LedgerWriteInput
                              type="text"
                              placeholder={t("iv-policy-coverage-name")}
                              aria-label={`${p.carrier_name} ${t("iv-policy-coverage-name")} ${idx + 1}`}
                              value={c.name}
                              onChange={(e) =>
                                setCoverageDrafts((prev) => {
                                  const list = [...(prev[p.id] ?? [])];
                                  list[idx] = { ...c, name: e.target.value };
                                  return { ...prev, [p.id]: list };
                                })
                              }
                            />
                            <LedgerWriteInput
                              type="text"
                              inputMode="decimal"
                              className={amountMonoClass}
                              style={{ width: "100px" }}
                              placeholder={
                                noPeekInput.isHidden(`pol-lim-${p.id}-${idx}`)
                                  ? "••••"
                                  : t("iv-policy-coverage-limit")
                              }
                              aria-label={`${p.carrier_name} ${t("iv-policy-coverage-limit")} ${idx + 1}`}
                              value={noPeekInput.isHidden(`pol-lim-${p.id}-${idx}`) ? "" : c.limit}
                              onChange={(e) => {
                                noPeekInput.markEdited(`pol-lim-${p.id}-${idx}`);
                                setCoverageDrafts((prev) => {
                                  const list = [...(prev[p.id] ?? [])];
                                  list[idx] = { ...c, limit: e.target.value };
                                  return { ...prev, [p.id]: list };
                                });
                              }}
                            />
                            <LedgerWriteInput
                              type="text"
                              inputMode="decimal"
                              className={amountMonoClass}
                              style={{ width: "100px" }}
                              placeholder={
                                noPeekInput.isHidden(`pol-ded-${p.id}-${idx}`)
                                  ? "••••"
                                  : t("iv-policy-coverage-deductible")
                              }
                              aria-label={`${p.carrier_name} ${t("iv-policy-coverage-deductible")} ${idx + 1}`}
                              value={noPeekInput.isHidden(`pol-ded-${p.id}-${idx}`) ? "" : c.deductible}
                              onChange={(e) => {
                                noPeekInput.markEdited(`pol-ded-${p.id}-${idx}`);
                                setCoverageDrafts((prev) => {
                                  const list = [...(prev[p.id] ?? [])];
                                  list[idx] = { ...c, deductible: e.target.value };
                                  return { ...prev, [p.id]: list };
                                });
                              }}
                            />
                            {vehicles.length > 0 && (
                              <LedgerWriteSelect
                                aria-label={`${p.carrier_name} ${t("iv-policy-coverage-vehicle")} ${idx + 1}`}
                                value={c.vehicle_id}
                                onChange={(e) =>
                                  setCoverageDrafts((prev) => {
                                    const list = [...(prev[p.id] ?? [])];
                                    list[idx] = { ...c, vehicle_id: e.target.value };
                                    return { ...prev, [p.id]: list };
                                  })
                                }
                              >
                                <option value="">{t("lp-loan-linked-none")}</option>
                                {vehicles.map((v) => (
                                  <option key={v.id} value={String(v.id)}>
                                    {v.nickname}
                                  </option>
                                ))}
                              </LedgerWriteSelect>
                            )}
                            <LedgerWriteButton
                              type="button"
                              className="btn-sm btn-danger"
                              onClick={() =>
                                setCoverageDrafts((prev) => ({
                                  ...prev,
                                  [p.id]: (prev[p.id] ?? []).filter((_, i) => i !== idx),
                                }))
                              }
                            >
                              {t("ret-beneficiary-remove")}
                            </LedgerWriteButton>
                          </div>
                        ))
                      )}
                    </div>

                    {/* Policy Beneficiaries */}
                    <BeneficiariesEditor
                      recordLabel={p.carrier_name}
                      savedBeneficiaries={p.beneficiaries}
                      drafts={benDrafts}
                      people={activePeople}
                      busy={isBusy}
                      lockEpoch={lockEpoch}
                      onAdd={() =>
                        setBeneficiaryDrafts((prev) => ({
                          ...prev,
                          [p.id]: [
                            ...(prev[p.id] ?? []),
                            { person_id: activePeople[0]!.id, percent: "" },
                          ],
                        }))
                      }
                      onChangePerson={(idx, personId) =>
                        setBeneficiaryDrafts((prev) => {
                          const list = [...(prev[p.id] ?? [])];
                          const existing = list[idx];
                          if (!existing) return prev;
                          list[idx] = { ...existing, person_id: personId };
                          return { ...prev, [p.id]: list };
                        })
                      }
                      onChangePercent={(idx, percent) =>
                        setBeneficiaryDrafts((prev) => {
                          const list = [...(prev[p.id] ?? [])];
                          const existing = list[idx];
                          if (!existing) return prev;
                          list[idx] = { ...existing, percent };
                          return { ...prev, [p.id]: list };
                        })
                      }
                      onRemove={(idx) =>
                        setBeneficiaryDrafts((prev) => ({
                          ...prev,
                          [p.id]: (prev[p.id] ?? []).filter((_, i) => i !== idx),
                        }))
                      }
                      onResetDrafts={() =>
                        setBeneficiaryDrafts((prev) => ({
                          ...prev,
                          [p.id]: p.beneficiaries.map((b) => ({
                            person_id: b.person_id,
                            percent: bpsToEditablePercent(b.percent_bps),
                          })),
                        }))
                      }
                      onSave={() => void handleSavePolicyBeneficiaries(p)}
                    />
                  </article>
                );
              })
            )}
          </section>

          {/* Right: Create/Edit Policy Form */}
          {policyForm}
        </div>
      )}
    </section>
  );
});
