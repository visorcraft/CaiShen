import { useEffect, useMemo, useRef, useState, type CSSProperties, type FormEvent } from "react";
import { useI18n } from "@/i18n/I18nProvider";
import {
  formatInteger,
  minorUnitsToEditableString,
  parseSanitizedDecimalToMinor,
  trySanitizeMoneyInput,
} from "@/i18n/format";
import type { StaticMessageId } from "@/i18n/keys";
import { IpcClientError, normalizeIpcError, type CaiShenClient } from "@/ipc/client";
import type {
  AccountRowDto,
  CadenceCode,
  PersonDto,
  PolicyRowDto,
  PropertyRowDto,
  VehicleRowDto,
} from "@/ipc/types";
import { localizeBucket } from "./StalenessBadge";

const SEEDED_POLICY_TYPES = ["home", "auto", "umbrella", "life", "renters", "other"] as const;

const CADENCES: readonly { readonly code: CadenceCode; readonly labelKey: StaticMessageId }[] = [
  { code: "weekly", labelKey: "cadence-weekly" },
  { code: "biweekly", labelKey: "cadence-biweekly" },
  { code: "semimonthly", labelKey: "cadence-semimonthly" },
  { code: "monthly", labelKey: "cadence-monthly" },
  { code: "quarterly", labelKey: "cadence-quarterly" },
  { code: "annual", labelKey: "cadence-annual" },
];

function formatBpsPercent(bps: number | null | undefined): string {
  if (bps === null || bps === undefined) return "";
  const whole = Math.trunc(bps / 100);
  const rem = Math.abs(bps % 100);
  if (rem === 0) return `${whole}%`;
  return `${whole}.${String(rem).padStart(2, "0").replace(/0+$/, "")}%`;
}

function bpsToEditablePercent(bps: number | null | undefined): string {
  if (bps === null || bps === undefined) return "";
  const whole = Math.trunc(bps / 100);
  const rem = Math.abs(bps % 100);
  if (rem === 0) return String(whole);
  return `${whole}.${String(rem).padStart(2, "0").replace(/0+$/, "")}`;
}

function parsePercentToBps(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const match = /^(\d{1,3})(?:\.(\d{1,2}))?$/.exec(trimmed);
  if (!match) return NaN;
  const bps = Number(match[1]) * 100 + Number((match[2] ?? "").padEnd(2, "0"));
  return bps >= 0 && bps <= 10000 ? bps : NaN;
}

interface CoverageDraft {
  name: string;
  limit: string;
  deductible: string;
  alloc: string;
  vehicle_id: string;
}

interface BeneficiaryDraft {
  person_id: number;
  percent: string;
}

interface WarrantyDraft {
  name: string;
  end_date: string;
  mileage_cap: string;
  notes: string;
}

export interface InsuranceVehiclesScreenProps {
  client: CaiShenClient;
  policies: PolicyRowDto[];
  vehicles: VehicleRowDto[];
  people: PersonDto[];
  accounts: AccountRowDto[];
  properties: PropertyRowDto[];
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
  prev?: Record<number, BeneficiaryDraft[]>,
): Record<number, BeneficiaryDraft[]> {
  const next: Record<number, BeneficiaryDraft[]> = {};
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

function buildVehicleValueDrafts(
  vehicles: readonly VehicleRowDto[],
  reportingScale: number,
  prev?: Record<number, string>,
): Record<number, string> {
  const next: Record<number, string> = {};
  for (const v of vehicles) {
    next[v.id] =
      prev && v.id in prev
        ? (prev[v.id] ?? "")
        : minorUnitsToEditableString(v.value_minor, reportingScale);
  }
  return next;
}

function buildVehicleOdoDateDrafts(
  vehicles: readonly VehicleRowDto[],
  today: string,
  prev?: Record<number, string>,
): Record<number, string> {
  const next: Record<number, string> = {};
  for (const v of vehicles) {
    next[v.id] = prev?.[v.id] || today;
  }
  return next;
}

function buildVehicleWarrantyDrafts(
  vehicles: readonly VehicleRowDto[],
  prev?: Record<number, WarrantyDraft[]>,
): Record<number, WarrantyDraft[]> {
  const next: Record<number, WarrantyDraft[]> = {};
  for (const v of vehicles) {
    next[v.id] =
      prev && v.id in prev
        ? prev[v.id]!
        : v.warranties.map((w) => ({
            name: w.name,
            end_date: w.end_date ?? "",
            mileage_cap: w.mileage_cap != null ? String(w.mileage_cap) : "",
            notes: w.notes ?? "",
          }));
  }
  return next;
}

export function InsuranceVehiclesScreen({
  client,
  policies,
  vehicles,
  people,
  accounts,
  properties,
  today,
  lockEpoch,
  reportingCurrency,
  reportingScale,
  onDataUpdated,
  onLockedError,
}: InsuranceVehiclesScreenProps) {
  const { locale, t, formatMoney, formatDate, formatError } = useI18n();
  const activePeople = useMemo(() => people.filter((p) => !p.archived), [people]);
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

  const [tab, setTab] = useState<"policies" | "vehicles">("policies");
  const [banner, setBanner] = useState<{ kind: "success" | "warning" | "error"; text: string } | null>(
    null,
  );
  const [revealedSecrets, setRevealedSecrets] = useState<Record<string, string | null>>({});

  // Inline drafts for policy cash values, coverages, beneficiaries
  const [cashValueDrafts, setCashValueDrafts] = useState<Record<number, string>>(() =>
    buildPolicyCashValueDrafts(policies, reportingScale),
  );
  const [coverageDrafts, setCoverageDrafts] = useState<Record<number, CoverageDraft[]>>(() =>
    buildPolicyCoverageDrafts(policies, reportingScale),
  );
  const [beneficiaryDrafts, setBeneficiaryDrafts] = useState<Record<number, BeneficiaryDraft[]>>(
    () => buildPolicyBeneficiaryDrafts(policies),
  );
  const [busyPolicyId, setBusyPolicyId] = useState<number | null>(null);

  // Inline drafts for vehicles (odometer, value, warranties)
  const [odoMilesDrafts, setOdoMilesDrafts] = useState<Record<number, string>>({});
  const [odoDateDrafts, setOdoDateDrafts] = useState<Record<number, string>>(() =>
    buildVehicleOdoDateDrafts(vehicles, today),
  );
  const [vehValueDrafts, setVehValueDrafts] = useState<Record<number, string>>(() =>
    buildVehicleValueDrafts(vehicles, reportingScale),
  );
  const [warrantyDrafts, setWarrantyDrafts] = useState<Record<number, WarrantyDraft[]>>(() =>
    buildVehicleWarrantyDrafts(vehicles),
  );
  const [busyVehicleId, setBusyVehicleId] = useState<number | null>(null);

  const prevPoliciesRef = useRef({ policies, reportingScale });
  const prevVehiclesRef = useRef({ vehicles, reportingScale, today });

  // Policy Create/Edit form state
  const [editingPolicyId, setEditingPolicyId] = useState<number | null>(null);
  const [editingPolicyVersion, setEditingPolicyVersion] = useState(1);
  const [polType, setPolType] = useState("home");
  const [polCarrier, setPolCarrier] = useState("");
  const [polNumber, setPolNumber] = useState("");
  const [polClearNumber, setPolClearNumber] = useState(false);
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

  // Vehicle Create/Edit form state
  const [editingVehicleId, setEditingVehicleId] = useState<number | null>(null);
  const [editingVehicleVersion, setEditingVehicleVersion] = useState(1);
  const [vehNickname, setVehNickname] = useState("");
  const [vehYear, setVehYear] = useState("");
  const [vehMake, setVehMake] = useState("");
  const [vehModel, setVehModel] = useState("");
  const [vehVin, setVehVin] = useState("");
  const [vehClearVin, setVehClearVin] = useState(false);
  const [vehVinLast, setVehVinLast] = useState("");
  const [vehPlate, setVehPlate] = useState("");
  const [vehPlateRegion, setVehPlateRegion] = useState("");
  const [vehOwnerId, setVehOwnerId] = useState<number>(activePeople[0]?.id ?? 0);
  const [vehBucket, setVehBucket] = useState("other_asset");
  const [vehCountsNw, setVehCountsNw] = useState(false);
  const [vehBusiness, setVehBusiness] = useState(false);
  const [vehBusinessTouched, setVehBusinessTouched] = useState(false);
  const [vehNotes, setVehNotes] = useState("");
  const [vehFormBusy, setVehFormBusy] = useState(false);

  // Wipe revealed secrets on lock
  useEffect(() => {
    setRevealedSecrets({});
  }, [lockEpoch]);

  useEffect(() => {
    if (activePeople.length > 0) {
      if (!activePeople.some((p) => p.id === polOwnerId)) setPolOwnerId(activePeople[0]!.id);
      if (!activePeople.some((p) => p.id === vehOwnerId)) setVehOwnerId(activePeople[0]!.id);
    }
  }, [activePeople, polOwnerId, vehOwnerId]);

  useEffect(() => {
    if (editingPolicyId === null && !polBusinessTouched) {
      const owner = activePeople.find((p) => p.id === polOwnerId);
      setPolBusiness(owner?.kind === "entity");
    }
  }, [editingPolicyId, polBusinessTouched, polOwnerId, activePeople]);

  useEffect(() => {
    if (editingVehicleId === null && !vehBusinessTouched) {
      const owner = activePeople.find((p) => p.id === vehOwnerId);
      setVehBusiness(owner?.kind === "entity");
    }
  }, [editingVehicleId, vehBusinessTouched, vehOwnerId, activePeople]);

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

  useEffect(() => {
    if (
      prevVehiclesRef.current.vehicles === vehicles &&
      prevVehiclesRef.current.reportingScale === reportingScale &&
      prevVehiclesRef.current.today === today
    ) {
      return;
    }
    prevVehiclesRef.current = { vehicles, reportingScale, today };
    setVehValueDrafts((prev) => buildVehicleValueDrafts(vehicles, reportingScale, prev));
    setOdoDateDrafts((prev) => buildVehicleOdoDateDrafts(vehicles, today, prev));
    setWarrantyDrafts((prev) => buildVehicleWarrantyDrafts(vehicles, prev));
  }, [vehicles, reportingScale, today]);

  const parseOptionalMoney = (raw: string): string | null => {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    const sanitized = trySanitizeMoneyInput(trimmed, locale);
    if (!sanitized.ok || !sanitized.value) {
      throw new IpcClientError("invalid_money");
    }
    const parsed = parseSanitizedDecimalToMinor(sanitized.value, reportingScale);
    if (!parsed.ok) {
      throw new IpcClientError("invalid_money");
    }
    return parsed.minorUnits;
  };

  const handleToggleReveal = async (
    entity: "policy" | "vehicle",
    id: number,
    field: "policy_number" | "vin",
  ) => {
    const key = `${entity}:${id}:${field}`;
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
      const res = await client.revealSecret({ entity, id, field });
      if (!mountedRef.current || lockEpochRef.current !== epoch) {
        return;
      }
      setRevealedSecrets((prev) => ({ ...prev, [key]: res.value }));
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
        revealBusyRef.current.delete(key);
      }
    }
  };

  const handleCopySecret = async (
    entity: "policy" | "vehicle",
    id: number,
    field: "policy_number" | "vin",
  ) => {
    const key = `${entity}:${id}:${field}`;
    if (copyBusyRef.current.has(key)) {
      return;
    }
    const epoch = lockEpochRef.current;
    copyBusyRef.current.add(key);
    try {
      const res = await client.copySecretToClipboard({ entity, id, field });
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
        copyBusyRef.current.delete(key);
      }
    }
  };

  const resetPolicyForm = () => {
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

  const startEditPolicy = (p: PolicyRowDto) => {
    setEditingPolicyId(p.id);
    setEditingPolicyVersion(p.version);
    setPolType(p.policy_type);
    setPolCarrier(p.carrier_name);
    setPolNumber("");
    setPolClearNumber(false);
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

      if (editingPolicyId !== null) {
        const updated = await client.updatePolicy({
          id: editingPolicyId,
          expected_version: editingPolicyVersion,
          clear_policy_number: polClearNumber,
          ...common,
        });
        setBanner({ kind: "success", text: t("iv-policy-updated", { name: updated.carrier_name }) });
      } else {
        const created = await client.createPolicy(common);
        setBanner({ kind: "success", text: t("iv-policy-created", { name: created.carrier_name }) });
      }
      resetPolicyForm();
      await onDataUpdated();
    } catch (err) {
      const ipcErr = normalizeIpcError(err);
      if (ipcErr.code === "locked") {
        onLockedError();
        return;
      }
      setBanner({ kind: "error", text: formatError(ipcErr.code) });
    } finally {
      setPolFormBusy(false);
    }
  };

  const handleSaveCashValue = async (p: PolicyRowDto) => {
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
      setCashValueDrafts((prev) => {
        const next = { ...prev };
        delete next[p.id];
        return next;
      });
      setBanner({ kind: "success", text: t("iv-policy-cash-value-saved", { name: p.carrier_name }) });
      await onDataUpdated();
    } catch (err) {
      const ipcErr = normalizeIpcError(err);
      if (ipcErr.code === "locked") {
        onLockedError();
        return;
      }
      setBanner({ kind: "error", text: formatError(ipcErr.code) });
    } finally {
      setBusyPolicyId(null);
    }
  };

  const handleSaveCoverages = async (p: PolicyRowDto) => {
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
      setCoverageDrafts((prev) => {
        const next = { ...prev };
        delete next[p.id];
        return next;
      });
      setBanner({ kind: "success", text: t("iv-policy-coverage-saved", { name: p.carrier_name }) });
      await onDataUpdated();
    } catch (err) {
      const ipcErr = normalizeIpcError(err);
      if (ipcErr.code === "locked") {
        onLockedError();
        return;
      }
      setBanner({ kind: "error", text: formatError(ipcErr.code) });
    } finally {
      setBusyPolicyId(null);
    }
  };

  const handleSavePolicyBeneficiaries = async (p: PolicyRowDto) => {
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
    setBusyPolicyId(p.id);
    setBanner(null);
    try {
      await client.setPolicyBeneficiaries({ policy_id: p.id, beneficiaries: parsed });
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
      const ipcErr = normalizeIpcError(err);
      if (ipcErr.code === "locked") {
        onLockedError();
        return;
      }
      setBanner({ kind: "error", text: formatError(ipcErr.code) });
    } finally {
      setBusyPolicyId(null);
    }
  };

  const handleDeletePolicy = async (id: number) => {
    setBanner(null);
    try {
      await client.deletePolicy(id);
      if (editingPolicyId === id) resetPolicyForm();
      setBanner({ kind: "success", text: t("iv-policy-deleted") });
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

  const resetVehicleForm = () => {
    setEditingVehicleId(null);
    setEditingVehicleVersion(1);
    setVehNickname("");
    setVehYear("");
    setVehMake("");
    setVehModel("");
    setVehVin("");
    setVehClearVin(false);
    setVehVinLast("");
    setVehPlate("");
    setVehPlateRegion("");
    setVehBucket("other_asset");
    setVehCountsNw(false);
    setVehBusinessTouched(false);
    setVehBusiness(false);
    setVehNotes("");
  };

  const startEditVehicle = (v: VehicleRowDto) => {
    setEditingVehicleId(v.id);
    setEditingVehicleVersion(v.version);
    setVehNickname(v.nickname);
    setVehYear(v.year != null ? String(v.year) : "");
    setVehMake(v.make ?? "");
    setVehModel(v.model ?? "");
    setVehVin("");
    setVehClearVin(false);
    setVehVinLast(v.vin_last ?? "");
    setVehPlate(v.plate ?? "");
    setVehPlateRegion(v.plate_region ?? "");
    setVehOwnerId(v.owner_person_id);
    setVehBucket(v.bucket || "other_asset");
    setVehCountsNw(v.counts_toward_net_worth);
    setVehBusiness(v.business);
    setVehBusinessTouched(true);
    setVehNotes(v.notes ?? "");
  };

  const handleSubmitVehicle = async (e: FormEvent) => {
    e.preventDefault();
    if (!vehNickname.trim() || !vehOwnerId) return;
    setVehFormBusy(true);
    setBanner(null);
    try {
      const common = {
        nickname: vehNickname.trim(),
        year: vehYear.trim() ? Number(vehYear.trim()) : null,
        make: vehMake.trim() || null,
        model: vehModel.trim() || null,
        vin: vehVin.trim() || null,
        vin_last: vehVinLast.trim() || null,
        plate: vehPlate.trim() || null,
        plate_region: vehPlateRegion.trim() || null,
        owner_person_id: vehOwnerId,
        bucket: vehBucket || "other_asset",
        counts_toward_net_worth: vehCountsNw,
        business: vehBusiness,
        notes: vehNotes.trim() || null,
      };
      if (editingVehicleId !== null) {
        const updated = await client.updateVehicle({
          id: editingVehicleId,
          expected_version: editingVehicleVersion,
          clear_vin: vehClearVin,
          ...common,
        });
        setBanner({ kind: "success", text: t("iv-vehicle-updated", { name: updated.nickname }) });
      } else {
        const created = await client.createVehicle(common);
        setBanner({ kind: "success", text: t("iv-vehicle-created", { name: created.nickname }) });
      }
      resetVehicleForm();
      await onDataUpdated();
    } catch (err) {
      const ipcErr = normalizeIpcError(err);
      if (ipcErr.code === "locked") {
        onLockedError();
        return;
      }
      setBanner({ kind: "error", text: formatError(ipcErr.code) });
    } finally {
      setVehFormBusy(false);
    }
  };

  const handleAddOdometer = async (v: VehicleRowDto) => {
    const milesRaw = (odoMilesDrafts[v.id] ?? "").trim();
    const miles = Number(milesRaw);
    if (!milesRaw || !Number.isInteger(miles) || miles < 0) {
      setBanner({ kind: "error", text: formatError("invalid_constraint") });
      return;
    }
    setBusyVehicleId(v.id);
    setBanner(null);
    try {
      await client.addVehicleOdometer({
        vehicle_id: v.id,
        miles,
        as_of: (odoDateDrafts[v.id] || today).trim(),
      });
      setOdoMilesDrafts((prev) => ({ ...prev, [v.id]: "" }));
      setBanner({ kind: "success", text: t("iv-vehicle-odometer-saved", { name: v.nickname }) });
      await onDataUpdated();
    } catch (err) {
      const ipcErr = normalizeIpcError(err);
      if (ipcErr.code === "locked") {
        onLockedError();
        return;
      }
      setBanner({ kind: "error", text: formatError(ipcErr.code) });
    } finally {
      setBusyVehicleId(null);
    }
  };

  const handleSaveVehicleValue = async (v: VehicleRowDto) => {
    setBusyVehicleId(v.id);
    setBanner(null);
    try {
      const amountMinor = parseOptionalMoney(vehValueDrafts[v.id] ?? "");
      await client.saveVehicleValue({
        vehicle_id: v.id,
        expected_version: v.version,
        amount_minor: amountMinor,
        as_of: today,
      });
      setVehValueDrafts((prev) => {
        const next = { ...prev };
        delete next[v.id];
        return next;
      });
      setBanner({ kind: "success", text: t("iv-vehicle-value-saved", { name: v.nickname }) });
      await onDataUpdated();
    } catch (err) {
      const ipcErr = normalizeIpcError(err);
      if (ipcErr.code === "locked") {
        onLockedError();
        return;
      }
      setBanner({ kind: "error", text: formatError(ipcErr.code) });
    } finally {
      setBusyVehicleId(null);
    }
  };

  const handleToggleVehicleCountsNw = async (v: VehicleRowDto) => {
    setBusyVehicleId(v.id);
    setBanner(null);
    try {
      await client.updateVehicle({
        id: v.id,
        expected_version: v.version,
        nickname: v.nickname,
        year: v.year ?? null,
        make: v.make ?? null,
        model: v.model ?? null,
        vin: null,
        clear_vin: false,
        vin_last: v.vin_last ?? null,
        plate: v.plate ?? null,
        plate_region: v.plate_region ?? null,
        owner_person_id: v.owner_person_id,
        bucket: v.bucket || "other_asset",
        counts_toward_net_worth: !v.counts_toward_net_worth,
        business: v.business,
        notes: v.notes ?? null,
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
      setBusyVehicleId(null);
    }
  };

  const handleSaveWarranties = async (v: VehicleRowDto) => {
    const rows = warrantyDrafts[v.id] ?? [];
    setBusyVehicleId(v.id);
    setBanner(null);
    try {
      const warranties = rows
        .filter((w) => w.name.trim().length > 0)
        .map((w) => ({
          name: w.name.trim(),
          end_date: w.end_date.trim() || null,
          mileage_cap: w.mileage_cap.trim() ? Number(w.mileage_cap.trim()) : null,
          notes: w.notes.trim() || null,
        }));
      await client.setVehicleWarranties({ vehicle_id: v.id, warranties });
      setWarrantyDrafts((prev) => {
        const next = { ...prev };
        delete next[v.id];
        return next;
      });
      setBanner({ kind: "success", text: t("iv-vehicle-warranty-saved", { name: v.nickname }) });
      await onDataUpdated();
    } catch (err) {
      const ipcErr = normalizeIpcError(err);
      if (ipcErr.code === "locked") {
        onLockedError();
        return;
      }
      setBanner({ kind: "error", text: formatError(ipcErr.code) });
    } finally {
      setBusyVehicleId(null);
    }
  };

  const handleDeleteVehicle = async (id: number) => {
    setBanner(null);
    try {
      await client.deleteVehicle(id);
      if (editingVehicleId === id) resetVehicleForm();
      setBanner({ kind: "success", text: t("iv-vehicle-deleted") });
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
      setBanner({ kind: "error", text: formatError(normalizeIpcError(err).code) });
    }
  };

  const formatMiles = (miles: number): string => formatInteger(locale, miles);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "12px", flex: 1, minHeight: 0 }}>
      <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", flexWrap: "wrap", gap: "8px" }}>
        <div>
          <h2 style={{ margin: 0 }}>{t("iv-title")}</h2>
          <div className="field-hint">{t("iv-subtitle")}</div>
        </div>
        <div className="chip-group" role="tablist" aria-label={t("iv-title")}>
          <button
            type="button"
            role="tab"
            className="chip"
            aria-selected={tab === "policies"}
            aria-pressed={tab === "policies"}
            onClick={() => setTab("policies")}
          >
            {t("iv-tab-policies")} ({policies.length})
          </button>
          <button
            type="button"
            role="tab"
            className="chip"
            aria-selected={tab === "vehicles"}
            aria-pressed={tab === "vehicles"}
            onClick={() => setTab("vehicles")}
          >
            {t("iv-tab-vehicles")} ({vehicles.length})
          </button>
        </div>
      </div>

      {banner && (
        <div className={`banner banner--${banner.kind}`} role="status" data-testid="iv-banner">
          <span>{banner.text}</span>
          <button type="button" className="btn-sm btn-subtle" onClick={() => setBanner(null)}>
            {t("settings-close")}
          </button>
        </div>
      )}

      {tab === "policies" ? (
        <div className="investments-layout">
          {/* Policies list */}
          <section className="investments-list" aria-label={t("iv-tab-policies")} data-testid="policies-list">
            {policies.length === 0 ? (
              <div className="banner">{t("iv-policies-empty")}</div>
            ) : (
              policies.map((p) => {
                const accentColor = p.is_joint
                  ? "var(--color-joint-accent)"
                  : p.primary_owner_color || "var(--accent)";
                const cardStyle = { "--row-owner-accent": accentColor } as CSSProperties;
                const secretKey = `policy:${p.id}:policy_number`;
                const isBusy = busyPolicyId === p.id;
                const covDrafts = coverageDrafts[p.id] ?? [];
                const benDrafts = beneficiaryDrafts[p.id] ?? [];

                return (
                  <article
                    key={p.id}
                    className="inv-card"
                    style={cardStyle}
                    data-testid={`policy-row-${p.id}`}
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
                        {p.is_joint && (
                          <span className="tag-badge tag-badge--joint">{t("badge-joint")}</span>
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
                      <div style={{ display: "flex", gap: "6px" }}>
                        {p.login_url && (
                          <button
                            type="button"
                            className="btn-sm btn-subtle"
                            onClick={() => void handleOpenLogin(p.login_url!)}
                          >
                            {t("register-open-login")}
                          </button>
                        )}
                        <button type="button" className="btn-sm" onClick={() => startEditPolicy(p)}>
                          {t("lp-prop-edit-btn")}
                        </button>
                        <button
                          type="button"
                          className="btn-sm btn-danger"
                          onClick={() => void handleDeletePolicy(p.id)}
                        >
                          {t("ret-benefits-delete")}
                        </button>
                      </div>
                    </div>

                    <div className="inv-amounts-row">
                      <div className="metric-item">
                        <span className="metric-label">{t("iv-policy-premium")}</span>
                        <span className="mono-num" style={{ fontWeight: 700 }}>
                          {formatMoney(p.premium_amount_minor, reportingCurrency, reportingScale)}
                        </span>
                      </div>
                      <div className="metric-item">
                        <span className="metric-label">{t("iv-policy-renewal")}</span>
                        <span className="mono-num">{formatDate(p.renewal_date)}</span>
                      </div>
                      <div className="metric-item" data-testid={`policy-next-premium-${p.id}`}>
                        <span className="metric-label">{t("iv-policy-next-premium")}</span>
                        <span className="mono-num">{formatDate(p.next_premium_on)}</span>
                      </div>
                      {p.death_benefit_minor && (
                        <div className="metric-item" data-testid={`policy-death-benefit-${p.id}`}>
                          <span className="metric-label">{t("iv-policy-death-benefit-note")}</span>
                          <span className="mono-num">
                            {formatMoney(p.death_benefit_minor, reportingCurrency, reportingScale)}
                          </span>
                        </div>
                      )}
                      <div className="metric-item" data-testid={`policy-cash-value-${p.id}`}>
                        <span className="metric-label">
                          {t("iv-policy-cash-value")} ({localizeBucket(p.cash_value_bucket, t)})
                        </span>
                        <span className="mono-num" style={{ fontWeight: 700 }}>
                          {formatMoney(p.cash_value_minor, reportingCurrency, reportingScale)}
                        </span>
                      </div>
                    </div>

                    {/* Secret Policy Number */}
                    <div className="secret-row" style={{ paddingTop: "6px", borderTop: "1px solid var(--separator)" }}>
                      <div>
                        <span className="field-label">{t("iv-policy-number")}</span>
                        {p.last4 && (
                          <span className="field-hint" style={{ marginLeft: "8px" }}>
                            ({t("col-last4")}: {p.last4})
                          </span>
                        )}
                        <div className="secret-value" data-testid={`policy-secret-${p.id}`}>
                          {!p.has_policy_number
                            ? t("balance-unknown-dash")
                            : secretKey in revealedSecrets
                              ? (revealedSecrets[secretKey] ?? t("balance-unknown-dash"))
                              : t("secret-masked")}
                        </div>
                      </div>
                      {p.has_policy_number && (
                        <div style={{ display: "flex", gap: "6px" }}>
                          <button
                            type="button"
                            className="btn-sm"
                            onClick={() => void handleToggleReveal("policy", p.id, "policy_number")}
                          >
                            {secretKey in revealedSecrets ? t("secret-hide") : t("secret-reveal")}
                          </button>
                          <button
                            type="button"
                            className="btn-sm"
                            onClick={() => void handleCopySecret("policy", p.id, "policy_number")}
                          >
                            {t("secret-copy")}
                          </button>
                        </div>
                      )}
                    </div>

                    {/* Cash Value entry */}
                    <div className="inv-detail-editor">
                      <input
                        type="text"
                        className="mono-num"
                        style={{ width: "160px" }}
                        aria-label={`${p.carrier_name} ${t("iv-policy-cash-value")}`}
                        value={cashValueDrafts[p.id] ?? ""}
                        disabled={isBusy}
                        onChange={(e) =>
                          setCashValueDrafts((prev) => ({ ...prev, [p.id]: e.target.value }))
                        }
                      />
                      <button
                        type="button"
                        className="btn-primary btn-sm"
                        disabled={isBusy}
                        onClick={() => void handleSaveCashValue(p)}
                      >
                        {t("iv-policy-cash-value-save")}
                      </button>
                    </div>

                    {/* Coverages Editor */}
                    <div style={{ display: "flex", flexDirection: "column", gap: "6px", paddingTop: "6px", borderTop: "1px solid var(--separator)" }}>
                      <div className="secret-row">
                        <strong>{t("iv-policy-coverages-title")}</strong>
                        <div style={{ display: "flex", gap: "6px" }}>
                          <button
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
                          </button>
                          <button
                            type="button"
                            className="btn-primary btn-sm"
                            disabled={isBusy}
                            onClick={() => void handleSaveCoverages(p)}
                          >
                            {t("iv-policy-coverage-save")}
                          </button>
                        </div>
                      </div>
                      {covDrafts.length === 0 ? (
                        <div className="field-hint">{t("iv-policy-coverages-empty")}</div>
                      ) : (
                        covDrafts.map((c, idx) => (
                          <div key={idx} className="quotes-form-inline">
                            <input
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
                            <input
                              type="text"
                              className="mono-num"
                              style={{ width: "100px" }}
                              placeholder={t("iv-policy-coverage-limit")}
                              value={c.limit}
                              onChange={(e) =>
                                setCoverageDrafts((prev) => {
                                  const list = [...(prev[p.id] ?? [])];
                                  list[idx] = { ...c, limit: e.target.value };
                                  return { ...prev, [p.id]: list };
                                })
                              }
                            />
                            <input
                              type="text"
                              className="mono-num"
                              style={{ width: "100px" }}
                              placeholder={t("iv-policy-coverage-deductible")}
                              value={c.deductible}
                              onChange={(e) =>
                                setCoverageDrafts((prev) => {
                                  const list = [...(prev[p.id] ?? [])];
                                  list[idx] = { ...c, deductible: e.target.value };
                                  return { ...prev, [p.id]: list };
                                })
                              }
                            />
                            {vehicles.length > 0 && (
                              <select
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
                              </select>
                            )}
                            <button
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
                            </button>
                          </div>
                        ))
                      )}
                    </div>

                    {/* Policy Beneficiaries */}
                    <div style={{ display: "flex", flexDirection: "column", gap: "6px", paddingTop: "6px", borderTop: "1px solid var(--separator)" }}>
                      <div className="secret-row">
                        <strong>{t("ret-beneficiaries-title")}</strong>
                        <div style={{ display: "flex", gap: "6px" }}>
                          {activePeople.length > 0 && (
                            <button
                              type="button"
                              className="btn-sm"
                              onClick={() =>
                                setBeneficiaryDrafts((prev) => ({
                                  ...prev,
                                  [p.id]: [
                                    ...(prev[p.id] ?? []),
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
                            onClick={() => void handleSavePolicyBeneficiaries(p)}
                          >
                            {t("ret-beneficiaries-save")}
                          </button>
                        </div>
                      </div>
                      {p.beneficiaries.length > 0 && (
                        <div className="chip-group">
                          {p.beneficiaries.map((b) => (
                            <span key={b.id} className="tag-badge">
                              {b.person_name}
                              {b.percent_bps != null ? ` (${formatBpsPercent(b.percent_bps)})` : ""}
                            </span>
                          ))}
                        </div>
                      )}
                      {benDrafts.map((bd, idx) => (
                        <div key={idx} className="quotes-form-inline">
                          <select
                            value={bd.person_id}
                            onChange={(e) =>
                              setBeneficiaryDrafts((prev) => {
                                const list = [...(prev[p.id] ?? [])];
                                list[idx] = { ...bd, person_id: Number(e.target.value) };
                                return { ...prev, [p.id]: list };
                              })
                            }
                          >
                            {activePeople.map((per) => (
                              <option key={per.id} value={per.id}>
                                {per.preferred_name}
                              </option>
                            ))}
                          </select>
                          <input
                            type="text"
                            className="mono-num"
                            style={{ width: "80px" }}
                            placeholder="50"
                            value={bd.percent}
                            onChange={(e) =>
                              setBeneficiaryDrafts((prev) => {
                                const list = [...(prev[p.id] ?? [])];
                                list[idx] = { ...bd, percent: e.target.value };
                                return { ...prev, [p.id]: list };
                              })
                            }
                          />
                          <button
                            type="button"
                            className="btn-sm btn-danger"
                            onClick={() =>
                              setBeneficiaryDrafts((prev) => ({
                                ...prev,
                                [p.id]: (prev[p.id] ?? []).filter((_, i) => i !== idx),
                              }))
                            }
                          >
                            {t("ret-beneficiary-remove")}
                          </button>
                        </div>
                      ))}
                    </div>
                  </article>
                );
              })
            )}
          </section>

          {/* Right: Create/Edit Policy Form */}
          <aside className="quotes-panel" data-testid="policy-form-panel">
            <section className="secret-box">
              <strong>
                {editingPolicyId !== null ? t("iv-policy-edit-title") : t("iv-policy-add-title")}
              </strong>
              {activePeople.length === 0 ? (
                <div className="field-hint">{t("dialog-account-need-person")}</div>
              ) : (
                <form className="form-grid" onSubmit={(e) => void handleSubmitPolicy(e)}>
                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "8px" }}>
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

                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "8px" }}>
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

                  <label className="field">
                    <span className="field-label">{t("iv-policy-number-input")}</span>
                    <input
                      type="password"
                      aria-label={t("iv-policy-number-input")}
                      value={polNumber}
                      onChange={(e) => {
                        setPolNumber(e.target.value);
                        setPolClearNumber(false);
                      }}
                    />
                  </label>

                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "8px" }}>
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

                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "8px" }}>
                    <label className="field">
                      <span className="field-label">{t("iv-policy-renewal")}</span>
                      <input
                        type="text"
                        className="mono-num"
                        placeholder="YYYY-MM-DD"
                        aria-label={t("iv-policy-renewal")}
                        value={polRenewal}
                        onChange={(e) => setPolRenewal(e.target.value)}
                      />
                    </label>
                    <label className="field">
                      <span className="field-label">{t("iv-policy-next-premium")}</span>
                      <input
                        type="text"
                        className="mono-num"
                        placeholder="YYYY-MM-DD"
                        aria-label={t("iv-policy-next-premium")}
                        value={polNextPremium}
                        onChange={(e) => setPolNextPremium(e.target.value)}
                      />
                    </label>
                  </div>

                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "8px" }}>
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

                  <label className="checkbox-field" style={{ alignItems: "center" }}>
                    <input
                      type="checkbox"
                      checked={polAutopay}
                      onChange={(e) => setPolAutopay(e.target.checked)}
                    />
                    <span>{t("iv-policy-autopay")}</span>
                  </label>

                  <label className="checkbox-field" style={{ alignItems: "center" }}>
                    <input
                      type="checkbox"
                      checked={polNoAutopayWarn}
                      onChange={(e) => setPolNoAutopayWarn(e.target.checked)}
                    />
                    <span>{t("iv-policy-no-autopay-warning")}</span>
                  </label>

                  <label className="checkbox-field" style={{ alignItems: "center" }}>
                    <input
                      type="checkbox"
                      checked={polCashCountsNw}
                      onChange={(e) => setPolCashCountsNw(e.target.checked)}
                    />
                    <span>{t("iv-policy-cash-value-counts")}</span>
                  </label>

                  <label className="checkbox-field" style={{ alignItems: "center" }}>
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

                  <div style={{ display: "flex", gap: "6px" }}>
                    <button
                      type="submit"
                      className="btn-primary btn-sm"
                      disabled={polFormBusy || !polCarrier.trim()}
                    >
                      {t("dialog-save")}
                    </button>
                    {editingPolicyId !== null && (
                      <button
                        type="button"
                        className="btn-sm btn-subtle"
                        onClick={resetPolicyForm}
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
      ) : (
        <div className="investments-layout">
          {/* Vehicles list */}
          <section className="investments-list" aria-label={t("iv-tab-vehicles")} data-testid="vehicles-list">
            {vehicles.length === 0 ? (
              <div className="banner">{t("iv-vehicles-empty")}</div>
            ) : (
              vehicles.map((v) => {
                const cardStyle = {
                  "--row-owner-accent": v.owner_color || "var(--accent)",
                } as CSSProperties;
                const vinKey = `vehicle:${v.id}:vin`;
                const isBusy = busyVehicleId === v.id;
                const warDrafts = warrantyDrafts[v.id] ?? [];

                return (
                  <article
                    key={v.id}
                    className="inv-card"
                    style={cardStyle}
                    data-testid={`vehicle-row-${v.id}`}
                  >
                    <div className="inv-card-header">
                      <div className="review-card-title-row">
                        {v.owner_color && (
                          <span
                            className="owner-dot"
                            style={{ background: v.owner_color }}
                            aria-hidden="true"
                          />
                        )}
                        <strong>{v.nickname}</strong>
                        <span className="field-hint">
                          {[v.year, v.make, v.model].filter(Boolean).join(" ")}
                        </span>
                        {v.plate && (
                          <span className="tag-badge mono-num">
                            {v.plate}
                            {v.plate_region ? ` (${v.plate_region})` : ""}
                          </span>
                        )}
                        <span className="tag-badge" data-testid={`vehicle-nw-badge-${v.id}`}>
                          {v.counts_toward_net_worth
                            ? localizeBucket(v.bucket, t)
                            : t("iv-vehicle-value-excluded-note")}
                        </span>
                      </div>

                      <div style={{ display: "flex", gap: "6px" }}>
                        <button
                          type="button"
                          className="btn-sm"
                          disabled={isBusy}
                          onClick={() => void handleToggleVehicleCountsNw(v)}
                        >
                          {t("iv-vehicle-counts-nw")}
                        </button>
                        <button type="button" className="btn-sm" onClick={() => startEditVehicle(v)}>
                          {t("lp-prop-edit-btn")}
                        </button>
                        <button
                          type="button"
                          className="btn-sm btn-danger"
                          onClick={() => void handleDeleteVehicle(v.id)}
                        >
                          {t("ret-benefits-delete")}
                        </button>
                      </div>
                    </div>

                    <div className="inv-amounts-row">
                      <div className="metric-item" data-testid={`vehicle-odometer-${v.id}`}>
                        <span className="metric-label">{t("iv-vehicle-odometer-title")}</span>
                        <span className="mono-num" style={{ fontWeight: 700 }}>
                          {v.current_odometer_miles != null
                            ? formatMiles(v.current_odometer_miles)
                            : t("balance-unknown-dash")}
                        </span>
                        {v.current_odometer_as_of && (
                          <span className="field-hint">{formatDate(v.current_odometer_as_of)}</span>
                        )}
                      </div>

                      <div className="metric-item" data-testid={`vehicle-value-${v.id}`}>
                        <span className="metric-label">{t("iv-vehicle-value-label")}</span>
                        <span className="mono-num" style={{ fontWeight: 700 }}>
                          {formatMoney(v.value_minor, reportingCurrency, reportingScale)}
                        </span>
                      </div>

                      <div className="metric-item">
                        <span className="metric-label">{t("col-owners")}</span>
                        <span>{v.owner_name}</span>
                      </div>
                    </div>

                    {/* Secret VIN */}
                    <div className="secret-row" style={{ paddingTop: "6px", borderTop: "1px solid var(--separator)" }}>
                      <div>
                        <span className="field-label">{t("iv-vehicle-vin")}</span>
                        {v.vin_last && (
                          <span className="field-hint" style={{ marginLeft: "8px" }}>
                            ({v.vin_last})
                          </span>
                        )}
                        <div className="secret-value" data-testid={`vehicle-vin-${v.id}`}>
                          {!v.has_vin
                            ? t("balance-unknown-dash")
                            : vinKey in revealedSecrets
                              ? (revealedSecrets[vinKey] ?? t("balance-unknown-dash"))
                              : t("secret-masked")}
                        </div>
                      </div>
                      {v.has_vin && (
                        <div style={{ display: "flex", gap: "6px" }}>
                          <button
                            type="button"
                            className="btn-sm"
                            onClick={() => void handleToggleReveal("vehicle", v.id, "vin")}
                          >
                            {vinKey in revealedSecrets ? t("secret-hide") : t("secret-reveal")}
                          </button>
                          <button
                            type="button"
                            className="btn-sm"
                            onClick={() => void handleCopySecret("vehicle", v.id, "vin")}
                          >
                            {t("secret-copy")}
                          </button>
                        </div>
                      )}
                    </div>

                    {/* Odometer + Value quick actions */}
                    <div className="inv-detail-editor">
                      <input
                        type="number"
                        min={0}
                        className="mono-num"
                        style={{ width: "120px" }}
                        placeholder={t("iv-vehicle-odometer-miles")}
                        aria-label={`${v.nickname} ${t("iv-vehicle-odometer-miles")}`}
                        value={odoMilesDrafts[v.id] ?? ""}
                        disabled={isBusy}
                        onChange={(e) =>
                          setOdoMilesDrafts((prev) => ({ ...prev, [v.id]: e.target.value }))
                        }
                      />
                      <input
                        type="text"
                        className="mono-num"
                        style={{ width: "120px" }}
                        aria-label={`${v.nickname} ${t("iv-vehicle-odometer-date")}`}
                        value={odoDateDrafts[v.id] ?? today}
                        disabled={isBusy}
                        onChange={(e) =>
                          setOdoDateDrafts((prev) => ({ ...prev, [v.id]: e.target.value }))
                        }
                      />
                      <button
                        type="button"
                        className="btn-sm"
                        disabled={isBusy}
                        onClick={() => void handleAddOdometer(v)}
                      >
                        {t("iv-vehicle-odometer-add")}
                      </button>

                      <input
                        type="text"
                        className="mono-num"
                        style={{ width: "130px" }}
                        placeholder={t("iv-vehicle-value-label")}
                        aria-label={`${v.nickname} ${t("iv-vehicle-value-label")}`}
                        value={vehValueDrafts[v.id] ?? ""}
                        disabled={isBusy}
                        onChange={(e) =>
                          setVehValueDrafts((prev) => ({ ...prev, [v.id]: e.target.value }))
                        }
                      />
                      <button
                        type="button"
                        className="btn-primary btn-sm"
                        disabled={isBusy}
                        onClick={() => void handleSaveVehicleValue(v)}
                      >
                        {t("lp-prop-save-value")}
                      </button>
                    </div>

                    {/* Warranties Section */}
                    <div style={{ display: "flex", flexDirection: "column", gap: "6px", paddingTop: "6px", borderTop: "1px solid var(--separator)" }}>
                      <div className="secret-row">
                        <strong>{t("iv-vehicle-warranties-title")}</strong>
                        <div style={{ display: "flex", gap: "6px" }}>
                          <button
                            type="button"
                            className="btn-sm"
                            disabled={isBusy}
                            onClick={() =>
                              setWarrantyDrafts((prev) => ({
                                ...prev,
                                [v.id]: [
                                  ...(prev[v.id] ?? []),
                                  { name: "", end_date: "", mileage_cap: "", notes: "" },
                                ],
                              }))
                            }
                          >
                            {t("iv-vehicle-warranty-add")}
                          </button>
                          <button
                            type="button"
                            className="btn-primary btn-sm"
                            disabled={isBusy}
                            onClick={() => void handleSaveWarranties(v)}
                          >
                            {t("iv-vehicle-warranty-save")}
                          </button>
                        </div>
                      </div>

                      {v.warranties.length > 0 && (
                        <div className="chip-group" data-testid={`vehicle-warranties-summary-${v.id}`}>
                          {v.warranties.map((w) => (
                            <span key={w.id} className="tag-badge">
                              {w.name}
                              {w.end_date ? ` · ${formatDate(w.end_date)}` : ""}
                              {w.remaining_miles != null
                                ? ` · ${t("iv-vehicle-warranty-remaining", { miles: formatMiles(w.remaining_miles) })}`
                                : ""}
                            </span>
                          ))}
                        </div>
                      )}

                      {warDrafts.length === 0 ? (
                        <div className="field-hint">{t("iv-vehicle-warranties-empty")}</div>
                      ) : (
                        warDrafts.map((w, idx) => (
                          <div key={idx} className="quotes-form-inline">
                            <input
                              type="text"
                              placeholder={t("iv-vehicle-warranty-name")}
                              aria-label={`${v.nickname} ${t("iv-vehicle-warranty-name")} ${idx + 1}`}
                              value={w.name}
                              onChange={(e) =>
                                setWarrantyDrafts((prev) => {
                                  const list = [...(prev[v.id] ?? [])];
                                  list[idx] = { ...w, name: e.target.value };
                                  return { ...prev, [v.id]: list };
                                })
                              }
                            />
                            <input
                              type="text"
                              className="mono-num"
                              style={{ width: "120px" }}
                              placeholder="YYYY-MM-DD"
                              aria-label={`${v.nickname} ${t("iv-vehicle-warranty-end")} ${idx + 1}`}
                              value={w.end_date}
                              onChange={(e) =>
                                setWarrantyDrafts((prev) => {
                                  const list = [...(prev[v.id] ?? [])];
                                  list[idx] = { ...w, end_date: e.target.value };
                                  return { ...prev, [v.id]: list };
                                })
                              }
                            />
                            <input
                              type="number"
                              className="mono-num"
                              style={{ width: "110px" }}
                              placeholder={t("iv-vehicle-warranty-cap")}
                              aria-label={`${v.nickname} ${t("iv-vehicle-warranty-cap")} ${idx + 1}`}
                              value={w.mileage_cap}
                              onChange={(e) =>
                                setWarrantyDrafts((prev) => {
                                  const list = [...(prev[v.id] ?? [])];
                                  list[idx] = { ...w, mileage_cap: e.target.value };
                                  return { ...prev, [v.id]: list };
                                })
                              }
                            />
                            <button
                              type="button"
                              className="btn-sm btn-danger"
                              onClick={() =>
                                setWarrantyDrafts((prev) => ({
                                  ...prev,
                                  [v.id]: (prev[v.id] ?? []).filter((_, i) => i !== idx),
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

          {/* Right: Create/Edit Vehicle Form */}
          <aside className="quotes-panel" data-testid="vehicle-form-panel">
            <section className="secret-box">
              <strong>
                {editingVehicleId !== null ? t("iv-vehicle-edit-title") : t("iv-vehicle-add-title")}
              </strong>
              {activePeople.length === 0 ? (
                <div className="field-hint">{t("dialog-account-need-person")}</div>
              ) : (
                <form className="form-grid" onSubmit={(e) => void handleSubmitVehicle(e)}>
                  <label className="field">
                    <span className="field-label">{t("iv-vehicle-nickname")}</span>
                    <input
                      type="text"
                      required
                      aria-label={t("iv-vehicle-nickname")}
                      value={vehNickname}
                      onChange={(e) => setVehNickname(e.target.value)}
                    />
                  </label>

                  <div style={{ display: "grid", gridTemplateColumns: "90px 1fr 1fr", gap: "8px" }}>
                    <label className="field">
                      <span className="field-label">{t("iv-vehicle-year")}</span>
                      <input
                        type="number"
                        aria-label={t("iv-vehicle-year")}
                        value={vehYear}
                        onChange={(e) => setVehYear(e.target.value)}
                      />
                    </label>
                    <label className="field">
                      <span className="field-label">{t("iv-vehicle-make")}</span>
                      <input
                        type="text"
                        aria-label={t("iv-vehicle-make")}
                        value={vehMake}
                        onChange={(e) => setVehMake(e.target.value)}
                      />
                    </label>
                    <label className="field">
                      <span className="field-label">{t("iv-vehicle-model")}</span>
                      <input
                        type="text"
                        aria-label={t("iv-vehicle-model")}
                        value={vehModel}
                        onChange={(e) => setVehModel(e.target.value)}
                      />
                    </label>
                  </div>

                  <label className="field">
                    <span className="field-label">{t("dialog-account-primary-owner")}</span>
                    <select
                      aria-label={t("dialog-account-primary-owner")}
                      value={vehOwnerId}
                      onChange={(e) => setVehOwnerId(Number(e.target.value))}
                    >
                      {activePeople.map((per) => (
                        <option key={per.id} value={per.id}>
                          {per.preferred_name}
                        </option>
                      ))}
                    </select>
                  </label>

                  <div style={{ display: "grid", gridTemplateColumns: "1fr 110px", gap: "8px" }}>
                    <label className="field">
                      <span className="field-label">{t("iv-vehicle-vin-input")}</span>
                      <input
                        type="password"
                        aria-label={t("iv-vehicle-vin-input")}
                        value={vehVin}
                        onChange={(e) => {
                          setVehVin(e.target.value);
                          setVehClearVin(false);
                        }}
                      />
                    </label>
                    <label className="field">
                      <span className="field-label">{t("iv-vehicle-vin-last")}</span>
                      <input
                        type="text"
                        maxLength={8}
                        aria-label={t("iv-vehicle-vin-last")}
                        value={vehVinLast}
                        onChange={(e) => setVehVinLast(e.target.value)}
                      />
                    </label>
                  </div>

                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "8px" }}>
                    <label className="field">
                      <span className="field-label">{t("iv-vehicle-plate")}</span>
                      <input
                        type="text"
                        aria-label={t("iv-vehicle-plate")}
                        value={vehPlate}
                        onChange={(e) => setVehPlate(e.target.value)}
                      />
                    </label>
                    <label className="field">
                      <span className="field-label">{t("iv-vehicle-plate-region")}</span>
                      <input
                        type="text"
                        aria-label={t("iv-vehicle-plate-region")}
                        value={vehPlateRegion}
                        onChange={(e) => setVehPlateRegion(e.target.value)}
                      />
                    </label>
                  </div>

                  <label className="checkbox-field" style={{ alignItems: "center" }}>
                    <input
                      type="checkbox"
                      checked={vehCountsNw}
                      onChange={(e) => setVehCountsNw(e.target.checked)}
                    />
                    <span>{t("iv-vehicle-counts-nw")}</span>
                  </label>

                  <label className="checkbox-field" style={{ alignItems: "center" }}>
                    <input
                      type="checkbox"
                      checked={vehBusiness}
                      onChange={(e) => {
                        setVehBusinessTouched(true);
                        setVehBusiness(e.target.checked);
                      }}
                    />
                    <span>{t("dialog-account-business")}</span>
                  </label>

                  <div style={{ display: "flex", gap: "6px" }}>
                    <button
                      type="submit"
                      className="btn-primary btn-sm"
                      disabled={vehFormBusy || !vehNickname.trim()}
                    >
                      {t("dialog-save")}
                    </button>
                    {editingVehicleId !== null && (
                      <button
                        type="button"
                        className="btn-sm btn-subtle"
                        onClick={resetVehicleForm}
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
      )}
    </div>
  );
}
