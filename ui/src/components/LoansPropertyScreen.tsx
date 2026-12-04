import { LedgerWriteButton, LedgerWriteForm, LedgerWriteInput, LedgerWriteSelect, useLedgerReadOnly } from "./LedgerWriteControls";
import { MaskedMoneyValue, useNoPeekInputMask } from "./MaskedValue";
import { DateInputWithToday } from "./DateInputWithToday";
import { PasswordInput } from "./PasswordInput";
import { useSearchTarget } from "@/hooks/useSearchTarget";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type FormEvent,
} from "react";
import { useI18n } from "@/i18n/I18nProvider";
import {
  defaultCurrencyScale,
  formatInteger,
  minorUnitsToEditableString,
  parseStrictBigInt,
} from "@/i18n/format";
import type { StaticMessageId } from "@/i18n/keys";
import {
  createIdempotencyKey,
  type CaiShenClient,
} from "@/ipc/client";
import { beginEditorSecretLoad } from "./revealEditorSecrets";
import type {
  AccountRowDto,
  LoanRowDto,
  LoansViewDto,
  PersonDto,
  PolicyRowDto,
  PropertiesViewDto,
  PropertyKind,
  PropertyRowDto,
  VehicleRowDto,
  ViewMode,
} from "@/ipc/types";
import { AdditionalOwnersPicker } from "./AdditionalOwnersPicker";
import { AssetsPropertyKpiStrip, computeAssetsPropertyKpiMetrics } from "./AssetsPropertyKpiStrip";
import { CollapsibleFormCard } from "./CollapsibleFormCard";
import {
  computeAssetsPersonCounts,
  computeLoanPersonCounts,
  computePropertyPersonCounts,
  computeVehiclePersonCounts,
  filterAssetsByPerson,
  filterLoansByPerson,
  filterPropertiesByPerson,
  filterVehiclesByPerson,
  type AssetsPropertyTab,
} from "./assetsPropertyFilters";
import { EmptyState } from "./EmptyState";
import { FooterAndSnapshot, SnapshotSummaryBar } from "./FooterAndSnapshot";
import { useGlobalPersonFilter, useReportGlobalPersonCounts } from "@/hooks/useGlobalPersonFilter";
import { PersonFilterBar } from "./PersonFilterBar";
import { computeFilteredFooter } from "./RegisterGrid";
import { CollapsibleHeaderSection, HeaderSummaryAmount, ScreenHeader, useScreenChrome, withScreenChrome } from "./ScreenHeader";
import { SecretFieldControl } from "./SecretFieldControl";
import { StalenessBadge, localizeBucket } from "./StalenessBadge";
import { StatusBanner, type BannerMessage } from "./StatusBanner";
import {
  ClosedBadge,
  StatusFilterBar,
  computeStatusCounts,
  filterNeedsClosedRows,
  isClosedOnDate,
  matchesStatusFilter,
  type AccountStatusFilter,
} from "./StatusFilterBar";
import { TabBar } from "./TabBar";
import { LoanRowChips, LoansSummaryBar } from "./LoanSummaryTelemetry";
import {
  LoanDueCountdownPill,
  LoanMaturityCountdownPill,
} from "./LoanCountdownPills";
import { Last4CopyPill } from "./Last4CopyPill";
import { HideZeroToggleChip } from "./HideZeroToggleChip";
import { PropertyEquityBar } from "./PropertyEquityBar";
import { VehicleWarrantyTelemetry } from "./VehicleWarrantyTelemetry";
import {
  AssetsPropertySpreadsheet,
  ViewModeToggle,
  computePropertyEquityAndLtv,
} from "./spreadsheet";
import {
  closeInlineAccount,
  confirmInlineAccountUnchanged,
  openInlineLoginUrl,
  reopenInlineAccount,
  saveInlineAccountBalance,
  saveInlineAccountLoginUrl,
} from "./spreadsheet/sheetActions";
import {
  buildAccountContextMenuEntries,
  copyPlainText,
  useContextMenu,
} from "./ContextMenu";
import { useConfirmDialog } from "./ConfirmDialog";
import { useToast } from "./ToastProvider";
import {
  STANDARD_CADENCES,
  bpsToEditablePercent,
  isHttpUrl,
  isZeroMinorBalance,
  ownerAccentColor,
  parseOptionalInt,
  parseOptionalMoneyMinor,
  parsePercentToBps,
} from "./formHelpers";
import { useScreenActions } from "./useScreenActions";
import { useSecretActions } from "./useSecretActions";

export {
  computeAssetsPersonCounts,
  computeLoanPersonCounts,
  computePropertyPersonCounts,
  computeVehiclePersonCounts,
  filterAssetsByPerson,
  filterLoansByPerson,
  filterPropertiesByPerson,
  filterVehiclesByPerson,
  type AssetsPropertyTab,
};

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

interface WarrantyDraft {
  name: string;
  end_date: string;
  mileage_cap: string;
  notes: string;
}

export interface LoansPropertyScreenProps {
  hasIgnoredPeople?: boolean;
  client: CaiShenClient;
  loansView: LoansViewDto;
  propertiesView: PropertiesViewDto;
  vehicles?: VehicleRowDto[];
  people: PersonDto[];
  policies?: PolicyRowDto[];
  loansStatusFilter?: AccountStatusFilter;
  onLoansStatusFilterChange?: (next: AccountStatusFilter) => void;
  propertiesStatusFilter?: AccountStatusFilter;
  onPropertiesStatusFilterChange?: (next: AccountStatusFilter) => void;
  viewMode?: ViewMode;
  onChangeViewMode?: (next: ViewMode) => void;
  maskAmounts?: boolean;
  enterAdvancesRow?: boolean;
  showZeroBalances?: boolean;
  onToggleShowZeroBalances?: (nextShowZero: boolean) => void;
  confirmBeforeDelete?: boolean;
  today: string;
  lockEpoch?: number;
  manualRefreshVersion?: number;
  reportingCurrency: string;
  reportingScale: number;
  onDataUpdated: () => Promise<void>;
  onLockedError: () => void;
  onSelectRow: (row: AccountRowDto) => void;
}

function buildLoanBalanceDrafts(
  rows: readonly LoanRowDto[],
  prev?: Record<number, string>,
  dirtyIds?: ReadonlySet<number>,
): Record<number, string> {
  const next: Record<number, string> = {};
  for (const item of rows) {
    const scale = item.account.currency_scale ?? defaultCurrencyScale(item.account.currency);
    next[item.account.id] =
      prev && dirtyIds?.has(item.account.id) && item.account.id in prev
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

export const LoansPropertyScreen = withScreenChrome(function LoansPropertyScreen({
  hasIgnoredPeople = false,
  client,
  loansView,
  propertiesView,
  vehicles = [],
  people,
  policies = [],
  loansStatusFilter,
  onLoansStatusFilterChange,
  propertiesStatusFilter,
  onPropertiesStatusFilterChange,
  viewMode = "boxes",
  onChangeViewMode,
  maskAmounts = false,
  enterAdvancesRow = true,
  showZeroBalances = true,
  onToggleShowZeroBalances,
  confirmBeforeDelete = true,
  today,
  lockEpoch = 0,
  manualRefreshVersion,
  reportingCurrency,
  reportingScale,
  onDataUpdated,
  onLockedError,
  onSelectRow,
}: LoansPropertyScreenProps) {
  const { locale, t, formatMoney, formatDate, formatError } = useI18n();
  const { onAddAccount } = useScreenChrome();
  const readOnly = useLedgerReadOnly();
  const { confirm } = useConfirmDialog();
  const { pushToast, getToastEpoch } = useToast();
  const noPeekInput = useNoPeekInputMask(maskAmounts, lockEpoch);
  const deletingVehicleIdsRef = useRef<Set<number>>(new Set());
  const { openContextMenu } = useContextMenu();
  const activePeople = useMemo(() => people.filter((p) => !p.archived), [people]);
  const [localLoansStatus, setLocalLoansStatus] = useState<AccountStatusFilter>("open");
  const [localPropertiesStatus, setLocalPropertiesStatus] = useState<AccountStatusFilter>("open");
  const effectiveLoansStatus = loansStatusFilter ?? localLoansStatus;
  const effectivePropertiesStatus = propertiesStatusFilter ?? localPropertiesStatus;
  const handleLoansStatusChange = onLoansStatusFilterChange ?? setLocalLoansStatus;
  const handlePropertiesStatusChange = onPropertiesStatusFilterChange ?? setLocalPropertiesStatus;

  const searchTable = useSearchTarget()?.table;
  const [tab, setTab] = useState<AssetsPropertyTab>(searchTable === "vehicle" ? "vehicles" : "property");
  const [personFilterState, setPersonFilterState] = useState<{
    epoch: number;
    personId: number | null;
  }>({ epoch: lockEpoch, personId: null });
  const globalPersonFilter = useGlobalPersonFilter();
  const setGlobalPersonId = globalPersonFilter?.setSelectedPersonId;
  const selectedPersonId: number | null =
    globalPersonFilter ? globalPersonFilter.selectedPersonId :
    personFilterState.epoch === lockEpoch &&
    (personFilterState.personId === null ||
      activePeople.some((p) => p.id === personFilterState.personId))
      ? personFilterState.personId
      : null;
  const setSelectedPersonId = useCallback(
    (personId: number | null) => {
      if (setGlobalPersonId) {
        setGlobalPersonId(personId);
        return;
      }
      setPersonFilterState({ epoch: lockEpoch, personId });
    },
    [lockEpoch, setGlobalPersonId],
  );
  const selectedPersonName = useMemo(() => {
    if (selectedPersonId === null) {
      return "";
    }
    return activePeople.find((p) => p.id === selectedPersonId)?.preferred_name ?? "";
  }, [activePeople, selectedPersonId]);

  const loansStatusCounts = useMemo(
    () =>
      computeStatusCounts(
        loansView.rows.filter(
          (item) => showZeroBalances || !isZeroMinorBalance(item.account.balance_minor),
        ),
        (item) => isClosedOnDate(item.account.closed_on, today),
        effectiveLoansStatus,
        filterNeedsClosedRows(effectiveLoansStatus),
      ),
    [loansView.rows, effectiveLoansStatus, showZeroBalances, today],
  );

  const loansBeforePersonFilter = useMemo(
    () =>
      loansView.rows.filter(
        (item) =>
          matchesStatusFilter(isClosedOnDate(item.account.closed_on, today), effectiveLoansStatus) &&
          (showZeroBalances || !isZeroMinorBalance(item.account.balance_minor)),
      ),
    [loansView.rows, effectiveLoansStatus, showZeroBalances, today],
  );
  const displayedLoans = useMemo(
    () => filterLoansByPerson(loansBeforePersonFilter, selectedPersonId),
    [loansBeforePersonFilter, selectedPersonId],
  );
  const hiddenZeroLoansCount = useMemo(() => {
    if (showZeroBalances) {
      return 0;
    }
    let count = 0;
    for (const item of loansView.rows) {
      if (
        matchesStatusFilter(isClosedOnDate(item.account.closed_on, today), effectiveLoansStatus) &&
        (selectedPersonId === null || item.account.owner_ids.includes(selectedPersonId)) &&
        isZeroMinorBalance(item.account.balance_minor)
      ) {
        count += 1;
      }
    }
    return count;
  }, [effectiveLoansStatus, loansView.rows, selectedPersonId, showZeroBalances, today]);
  const loanAccountRows = useMemo(() => displayedLoans.map((r) => r.account), [displayedLoans]);
  const effectiveLoansFooter = useMemo(
    () =>
      effectiveLoansStatus === "closed" || !showZeroBalances || selectedPersonId !== null
        ? computeFilteredFooter(
            loanAccountRows,
            loansView.footer,
            selectedPersonId,
            reportingCurrency,
            today,
          )
        : loansView.footer,
    [
      effectiveLoansStatus,
      loanAccountRows,
      loansView.footer,
      reportingCurrency,
      selectedPersonId,
      showZeroBalances,
      today,
    ],
  );
  const propertiesStatusCounts = useMemo(
    () =>
      computeStatusCounts(
        propertiesView.rows,
        (prop) => isClosedOnDate(prop.closed_on, today),
        effectivePropertiesStatus,
        filterNeedsClosedRows(effectivePropertiesStatus),
      ),
    [propertiesView.rows, effectivePropertiesStatus, today],
  );

  const propertiesBeforePersonFilter = useMemo(
    () =>
      propertiesView.rows.filter((prop) =>
        matchesStatusFilter(isClosedOnDate(prop.closed_on, today), effectivePropertiesStatus),
      ),
    [propertiesView.rows, effectivePropertiesStatus, today],
  );
  const displayedProperties = useMemo(
    () => filterPropertiesByPerson(propertiesBeforePersonFilter, selectedPersonId),
    [propertiesBeforePersonFilter, selectedPersonId],
  );
  const displayedVehicles = useMemo(
    () => filterVehiclesByPerson(vehicles, selectedPersonId),
    [vehicles, selectedPersonId],
  );
  const activeTabPersonCounts = useMemo(
    () =>
      computeAssetsPersonCounts(
        {
          properties: propertiesBeforePersonFilter,
          vehicles,
          loans: loansBeforePersonFilter,
        },
        tab,
      ),
    [loansBeforePersonFilter, propertiesBeforePersonFilter, tab, vehicles],
  );
  const activeTabBeforePersonCount =
    tab === "property"
      ? propertiesBeforePersonFilter.length
      : tab === "vehicles"
        ? vehicles.length
        : loansBeforePersonFilter.length;
  const activeTabDisplayedCount =
    tab === "property"
      ? displayedProperties.length
      : tab === "vehicles"
        ? displayedVehicles.length
        : displayedLoans.length;
  const showPersonEmptyState =
    selectedPersonId !== null &&
    activeTabDisplayedCount === 0 &&
    activeTabBeforePersonCount > 0;
  const personEmptyMessage =
    tab === "property"
      ? t("lp-prop-no-person-matches", { person: selectedPersonName })
      : tab === "vehicles"
        ? t("lp-veh-no-person-matches", { person: selectedPersonName })
        : t("lp-loan-no-person-matches", { person: selectedPersonName });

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

  // Inline drafts for vehicles (odometer and warranties)
  const [odoMilesDrafts, setOdoMilesDrafts] = useState<Record<number, string>>({});
  const [odoDateDrafts, setOdoDateDrafts] = useState<Record<number, string>>(() =>
    buildVehicleOdoDateDrafts(vehicles, today),
  );
  const [warrantyDrafts, setWarrantyDrafts] = useState<Record<number, WarrantyDraft[]>>(() =>
    buildVehicleWarrantyDrafts(vehicles),
  );
  const [busyVehicleId, setBusyVehicleId] = useState<number | null>(null);
  const prevVehiclesRef = useRef({ vehicles, today });

  // Vehicle Create/Edit form state
  const [editingVehicleId, setEditingVehicleId] = useState<number | null>(null);
  const [vehEditFocusSeq, setVehEditFocusSeq] = useState(0);
  const [editingVehicleVersion, setEditingVehicleVersion] = useState(1);
  const [vehNickname, setVehNickname] = useState("");
  const [vehYear, setVehYear] = useState("");
  const [vehMake, setVehMake] = useState("");
  const [vehModel, setVehModel] = useState("");
  const [vehVin, setVehVin] = useState("");
  const [vehClearVin, setVehClearVin] = useState(false);
  const vehSecretLoadGen = useRef(0);
  const vehClearVinRef = useRef(false);
  vehClearVinRef.current = vehClearVin;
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

  // Loan balance + detail drafts
  const [loanBalanceDrafts, setLoanBalanceDrafts] = useState<Record<number, string>>(() =>
    buildLoanBalanceDrafts(loansView.rows),
  );
  const loanBalanceBases = useRef(new Map<number, AccountRowDto>());
  const [loanDetailDrafts, setLoanDetailDrafts] = useState<Record<number, LoanDetailDraft>>(() =>
    buildLoanDetailDrafts(loansView.rows),
  );
  const [busyLoanId, setBusyLoanId] = useState<number | null>(null);

  const [valuation, setValuation] = useState<{
    kind: "property" | "vehicle";
    id: number;
    version: number;
    input: string;
  } | null>(null);
  const valuationButtonRef = useRef<HTMLButtonElement>(null);
  const valuationInputRef = useRef<HTMLInputElement>(null);
  const valuationKind = valuation?.kind;
  const valuationId = valuation?.id;
  useEffect(() => {
    if (valuationId !== undefined) valuationInputRef.current?.focus();
  }, [valuationKind, valuationId]);
  const [valuationBusy, setValuationBusy] = useState(false);
  const valuationBusyRef = useRef(false);

  const prevLoansRowsRef = useRef(loansView.rows);

  // Property create/edit form state
  const [editingPropId, setEditingPropId] = useState<number | null>(null);
  const [propEditFocusSeq, setPropEditFocusSeq] = useState(0);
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

  // Add loan form state
  const [loanName, setLoanName] = useState("");
  const [loanLoginUrl, setLoanLoginUrl] = useState("");
  const [loanSubtype, setLoanSubtype] = useState("");
  const [loanOwnerId, setLoanOwnerId] = useState<number>(activePeople[0]?.id ?? 0);
  const [loanCurrency, setLoanCurrency] = useState(reportingCurrency);
  const [loanDueDay, setLoanDueDay] = useState("");
  const [loanBusiness, setLoanBusiness] = useState(false);
  const [loanBusinessTouched, setLoanBusinessTouched] = useState(false);
  const [loanNotes, setLoanNotes] = useState("");
  const [loanFormBusy, setLoanFormBusy] = useState(false);

  // Collapsible form card expansion overrides (fenced by lockEpoch; defaults to expanded only when empty)
  const [propFormOverride, setPropFormOverride] = useState<{
    epoch: number;
    open: boolean;
  } | null>(null);
  const [vehFormOverride, setVehFormOverride] = useState<{
    epoch: number;
    open: boolean;
  } | null>(null);
  const [loanFormOverride, setLoanFormOverride] = useState<{
    epoch: number;
    open: boolean;
  } | null>(null);
  const prevLockEpochRef = useRef(lockEpoch);
  const lockEpochRef = useRef(lockEpoch);
  lockEpochRef.current = lockEpoch;
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useLayoutEffect(() => {
    if (prevLockEpochRef.current === lockEpoch) {
      return;
    }
    prevLockEpochRef.current = lockEpoch;
    setEditingPropId(null);
    setEditingVehicleId(null);
    setPropEditFocusSeq(0);
    setVehEditFocusSeq(0);
    setValuation(null);
    valuationBusyRef.current = false;
    setValuationBusy(false);
    setPropFormOverride(null);
    setVehFormOverride(null);
    setLoanFormOverride(null);
    setLoanLoginUrl("");
    setVehVin("");
    setVehClearVin(false);
    loanBalanceBases.current.clear();
    setBusyLoanId(null);
    setBanner(null);
  }, [lockEpoch]);

  const propFormExpanded =
    editingPropId !== null
      ? true
      : propFormOverride !== null && propFormOverride.epoch === lockEpoch
        ? propFormOverride.open
        : propertiesView.rows.length === 0;

  const vehFormExpanded =
    editingVehicleId !== null
      ? true
      : vehFormOverride !== null && vehFormOverride.epoch === lockEpoch
        ? vehFormOverride.open
        : vehicles.length === 0;

  const loanFormExpanded =
    loanFormOverride !== null && loanFormOverride.epoch === lockEpoch
      ? loanFormOverride.open
      : loansView.rows.length === 0;

  const handlePropFormExpandedChange = useCallback(
    (next: boolean) => {
      if (!next && editingPropId !== null) {
        setEditingPropId(null);
      }
      setPropFormOverride({ epoch: lockEpoch, open: next });
    },
    [editingPropId, lockEpoch],
  );

  const handleVehFormExpandedChange = useCallback(
    (next: boolean) => {
      if (!next && editingVehicleId !== null) {
        setEditingVehicleId(null);
      }
      setVehFormOverride({ epoch: lockEpoch, open: next });
    },
    [editingVehicleId, lockEpoch],
  );

  const handleLoanFormExpandedChange = useCallback(
    (next: boolean) => {
      setLoanFormOverride({ epoch: lockEpoch, open: next });
    },
    [lockEpoch],
  );

  useEffect(() => {
    if (activePeople.length > 0) {
      if (!activePeople.some((p) => p.id === primaryOwnerId)) {
        setPrimaryOwnerId(activePeople[0]!.id);
      }
      if (!activePeople.some((p) => p.id === vehOwnerId)) {
        setVehOwnerId(activePeople[0]!.id);
      }
      if (!activePeople.some((p) => p.id === loanOwnerId)) {
        setLoanOwnerId(activePeople[0]!.id);
      }
    }
  }, [activePeople, primaryOwnerId, vehOwnerId, loanOwnerId]);

  useEffect(() => {
    if (!loanBusinessTouched) {
      const owner = activePeople.find((p) => p.id === loanOwnerId);
      setLoanBusiness(owner?.kind === "entity");
    }
  }, [loanBusinessTouched, loanOwnerId, activePeople]);

  useEffect(() => {
    if (editingVehicleId === null && !vehBusinessTouched) {
      const owner = activePeople.find((p) => p.id === vehOwnerId);
      setVehBusiness(owner?.kind === "entity");
    }
  }, [editingVehicleId, vehBusinessTouched, vehOwnerId, activePeople]);

  useEffect(() => {
    if (
      prevVehiclesRef.current.vehicles === vehicles &&
      prevVehiclesRef.current.today === today
    ) {
      return;
    }
    prevVehiclesRef.current = { vehicles, today };
    setOdoDateDrafts((prev) => buildVehicleOdoDateDrafts(vehicles, today, prev));
    setWarrantyDrafts((prev) => buildVehicleWarrantyDrafts(vehicles, prev));
  }, [vehicles, today]);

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
    const dirtyLoanIds = new Set(loanBalanceBases.current.keys());
    setLoanBalanceDrafts((prev) => buildLoanBalanceDrafts(loansView.rows, prev, dirtyLoanIds));
    setLoanDetailDrafts((prev) => buildLoanDetailDrafts(loansView.rows, prev));
  }, [loansView.rows]);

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
    if (noPeekInput.isHidden(`loan-bal-${item.account.id}`)) {
      return;
    }
    const baseline = loanBalanceBases.current.get(item.account.id);
    if (!baseline) {
      return;
    }
    const raw = (loanBalanceDrafts[item.account.id] ?? "").trim();
    setBusyLoanId(item.account.id);
    setBanner(null);
    try {
      let amountMinor: string | null = null;
      if (raw.length > 0) {
        try {
          const scale = baseline.currency_scale ?? defaultCurrencyScale(baseline.currency);
          amountMinor = parseLocalOptMoney(raw, scale);
        } catch {
          setBanner({ kind: "error", text: t("register-invalid-money") });
          return;
        }
      }

      const res = await client.saveBalance({
        account_id: item.account.id,
        expected_version: baseline.version,
        idempotency_key: createIdempotencyKey(),
        edit: { kind: "set", amount_minor: amountMinor, as_of: today },
      }, baseline);
      if (prevLockEpochRef.current !== lockEpoch) return;
      if (res.outcome === "conflict") {
        loanBalanceBases.current.set(item.account.id, res.row);
        setBanner(null);
        await onDataUpdated();
        return;
      } else {
        setBanner({
          kind: "success",
          text:
            amountMinor === null
              ? t("review-saved-cleared", { name: item.account.name })
              : t("review-saved-applied", { name: item.account.name }),
        });
      }
      loanBalanceBases.current.delete(item.account.id);
      setLoanBalanceDrafts((prev) => {
        const next = { ...prev };
        delete next[item.account.id];
        return next;
      });
      await onDataUpdated();
    } catch (err) {
      if (prevLockEpochRef.current === lockEpoch) handleError(err);
    } finally {
      if (prevLockEpochRef.current === lockEpoch) setBusyLoanId(null);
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

  const openValuation = (
    kind: "property" | "vehicle",
    row: PropertyRowDto | VehicleRowDto,
    button: HTMLButtonElement,
  ) => {
    if (valuationBusyRef.current || busyVehicleId !== null) return;
    if (valuation?.kind === kind && valuation.id === row.id) {
      closeValuation();
      return;
    }
    valuationButtonRef.current = button;
    setValuation({
      kind,
      id: row.id,
      version: row.version,
      input: minorUnitsToEditableString(row.value_minor, reportingScale),
    });
  };

  const closeValuation = () => {
    setValuation(null);
    valuationButtonRef.current?.focus();
  };

  const saveValuation = async (name: string, clear = false) => {
    if (!valuation || valuationBusyRef.current || busyVehicleId !== null) return;
    let amountMinor: string | null;
    try {
      amountMinor = clear ? null : parseLocalOptMoney(valuation.input, reportingScale);
    } catch {
      setBanner({ kind: "error", text: t("register-invalid-money") });
      return;
    }
    const { id, kind, version } = valuation;
    valuationBusyRef.current = true;
    setValuationBusy(true);
    setBanner(null);
    try {
      const request = { expected_version: version, amount_minor: amountMinor, as_of: today };
      if (kind === "property") {
        await client.savePropertyValue({ ...request, property_id: id });
      } else {
        await client.saveVehicleValue({ ...request, vehicle_id: id });
      }
      if (prevLockEpochRef.current !== lockEpoch) return;
      closeValuation();
      setBanner({
        kind: "success",
        text: amountMinor === null
          ? t("lp-prop-value-cleared", { name })
          : t(kind === "vehicle" ? "iv-vehicle-value-saved" : "lp-prop-value-saved", { name }),
      });
      await onDataUpdated();
    } catch (err) {
      if (prevLockEpochRef.current === lockEpoch) handleError(err);
    } finally {
      if (prevLockEpochRef.current === lockEpoch) {
        valuationBusyRef.current = false;
        setValuationBusy(false);
      }
    }
  };

  const renderValuation = (kind: "property" | "vehicle", row: PropertyRowDto | VehicleRowDto) => {
    if (valuation?.kind !== kind || valuation.id !== row.id) return null;
    const label = t(kind === "property" ? "lp-prop-value-label" : "iv-vehicle-value-label");
    const busy = valuationBusy || (kind === "vehicle" && busyVehicleId === row.id);
    return (
      <LedgerWriteForm
        className="inv-detail-editor"
        onSubmit={(e) => {
          e.preventDefault();
          void saveValuation(row.nickname);
        }}
        onKeyDown={(e) => {
          if (e.key === "Escape" && !busy) {
            e.preventDefault();
            e.stopPropagation();
            closeValuation();
          }
        }}
      >
        <input
          ref={valuationInputRef}
          type="text"
          inputMode="decimal"
          className="mono-num"
          style={{ width: "170px" }}
          aria-label={`${row.nickname} ${label}`}
          placeholder={kind === "property" ? t("lp-prop-value-placeholder") : label}
          value={valuation.input}
          disabled={busy}
          onChange={(e) => setValuation({ ...valuation, input: e.target.value })}
        />
        <button type="button" className="btn-sm btn-subtle" disabled={busy} onClick={closeValuation}>
          {t("dialog-cancel")}
        </button>
        <LedgerWriteButton
          type="button"
          className="btn-sm btn-subtle"
          disabled={busy}
          onClick={() => void saveValuation(row.nickname, true)}
        >
          {t("lp-prop-clear-value")}
        </LedgerWriteButton>
        <button type="submit" className="btn-primary btn-sm" disabled={busy} aria-busy={busy || undefined}>
          {t("lp-prop-save-value")}
        </button>
      </LedgerWriteForm>
    );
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
    setPropEditFocusSeq((seq) => seq + 1);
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
    setPropFormOverride({ epoch: lockEpoch, open: true });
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

      const startEpoch = lockEpochRef.current;
      if (editingPropId !== null) {
        const updated = await client.updateProperty({
          id: editingPropId,
          expected_version: editingPropVersion,
          ...common,
        });
        if (!mountedRef.current || lockEpochRef.current !== startEpoch) return;
        pushToast({ kind: "success", text: t("lp-prop-updated", { name: updated.nickname }) });
      } else {
        const created = await client.createProperty(common);
        if (!mountedRef.current || lockEpochRef.current !== startEpoch) return;
        pushToast({ kind: "success", text: t("lp-prop-created", { name: created.nickname }) });
      }
      resetPropertyForm();
      setPropFormOverride({ epoch: lockEpoch, open: false });
      await onDataUpdated();
    } catch (err) {
      if (mountedRef.current) handleError(err);
    } finally {
      if (mountedRef.current) setPropFormBusy(false);
    }
  };

  const loadStoredVehicleVin = (vehicle: VehicleRowDto) => {
    beginEditorSecretLoad(
      client,
      vehicle.has_vin ? [{ entity: "vehicle", id: vehicle.id, field: "vin" }] : [],
      {
        generation: vehSecretLoadGen,
        epoch: lockEpochRef,
        onLocked: onLockedError,
        apply: (values) => {
          const vin = values.vin;
          if (!vin) return;
          setVehVin((prev) => (prev === "" && !vehClearVinRef.current ? vin : prev));
        },
      },
    );
  };

  const resetVehicleForm = () => {
    vehSecretLoadGen.current += 1;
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
    setVehEditFocusSeq((seq) => seq + 1);
    setEditingVehicleVersion(v.version);
    setVehNickname(v.nickname);
    setVehYear(v.year != null ? String(v.year) : "");
    setVehMake(v.make ?? "");
    setVehModel(v.model ?? "");
    setVehVin("");
    setVehClearVin(false);
    vehClearVinRef.current = false;
    setVehVinLast(v.vin_last ?? "");
    loadStoredVehicleVin(v);
    setVehPlate(v.plate ?? "");
    setVehPlateRegion(v.plate_region ?? "");
    setVehOwnerId(v.owner_person_id);
    setVehBucket(v.bucket || "other_asset");
    setVehCountsNw(v.counts_toward_net_worth);
    setVehBusiness(v.business);
    setVehBusinessTouched(true);
    setVehNotes(v.notes ?? "");
    setVehFormOverride({ epoch: lockEpoch, open: true });
  };

  const handleSubmitVehicle = async (e: FormEvent) => {
    e.preventDefault();
    if (!vehNickname.trim() || !vehOwnerId) return;
    const parsedYear = parseOptionalInt(vehYear, 1886, 2200);
    if (parsedYear === "INVALID") {
      setBanner({ kind: "error", text: formatError("invalid_constraint") });
      return;
    }
    setVehFormBusy(true);
    setBanner(null);
    try {
      const common = {
        nickname: vehNickname.trim(),
        year: parsedYear,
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
      const startEpoch = lockEpochRef.current;
      if (editingVehicleId !== null) {
        const updated = await client.updateVehicle({
          id: editingVehicleId,
          expected_version: editingVehicleVersion,
          clear_vin: vehClearVin,
          ...common,
        });
        if (!mountedRef.current || lockEpochRef.current !== startEpoch) return;
        pushToast({ kind: "success", text: t("iv-vehicle-updated", { name: updated.nickname }) });
      } else {
        const created = await client.createVehicle(common);
        if (!mountedRef.current || lockEpochRef.current !== startEpoch) return;
        pushToast({ kind: "success", text: t("iv-vehicle-created", { name: created.nickname }) });
      }
      resetVehicleForm();
      setVehFormOverride({ epoch: lockEpoch, open: false });
      await onDataUpdated();
    } catch (err) {
      if (mountedRef.current) handleError(err);
    } finally {
      if (mountedRef.current) setVehFormBusy(false);
    }
  };

  const resetLoanForm = () => {
    setLoanName("");
    setLoanLoginUrl("");
    setLoanSubtype("");
    setLoanCurrency(reportingCurrency);
    setLoanDueDay("");
    setLoanBusinessTouched(false);
    setLoanBusiness(false);
    setLoanNotes("");
  };

  const handleSubmitLoan = async (e: FormEvent) => {
    e.preventDefault();
    if (!loanName.trim() || !loanOwnerId) {
      return;
    }
    const parsedDueDay = parseOptionalInt(loanDueDay, 1, 31);
    if (parsedDueDay === "INVALID") {
      setBanner({ kind: "error", text: formatError("invalid_constraint") });
      return;
    }
    const loginUrl = loanLoginUrl.trim();
    if (loginUrl && !isHttpUrl(loginUrl)) {
      setBanner({ kind: "error", text: formatError("invalid_url") });
      return;
    }
    const startEpoch = lockEpochRef.current;
    setLoanFormBusy(true);
    setBanner(null);
    try {
      const created = await client.createAccount({
        name: loanName.trim(),
        kind: "loan",
        subtype: loanSubtype || null,
        primary_owner_id: loanOwnerId,
        additional_owner_ids: [],
        currency: loanCurrency.trim().toUpperCase() || reportingCurrency,
        bucket: "liability",
        credit_limit_minor: null,
        annual_fee_minor: null,
        due_day: parsedDueDay,
        statement_close_day: null,
        login_url: loginUrl || null,
        login_username: null,
        notes: loanNotes.trim() || null,
        secret_note: null,
        last4: null,
        business: loanBusiness,
      });
      if (!mountedRef.current || lockEpochRef.current !== startEpoch) return;
      pushToast({ kind: "success", text: t("lp-loan-created", { name: created.name }) });
      resetLoanForm();
      setLoanFormOverride({ epoch: lockEpoch, open: false });
      await onDataUpdated();
    } catch (err) {
      if (mountedRef.current && lockEpochRef.current === startEpoch) handleError(err);
    } finally {
      if (mountedRef.current && lockEpochRef.current === startEpoch) setLoanFormBusy(false);
    }
  };

  const handleAddOdometer = async (v: VehicleRowDto) => {
    const miles = parseOptionalInt(odoMilesDrafts[v.id] ?? "", 0, Number.MAX_SAFE_INTEGER);
    if (miles === null || miles === "INVALID") {
      setBanner({ kind: "error", text: formatError("invalid_constraint") });
      return;
    }
    const startEpoch = lockEpochRef.current;
    setBusyVehicleId(v.id);
    setBanner(null);
    try {
      await client.addVehicleOdometer({
        vehicle_id: v.id,
        miles,
        as_of: (odoDateDrafts[v.id] || today).trim(),
      });
      if (!mountedRef.current || lockEpochRef.current !== startEpoch) return;
      setOdoMilesDrafts((prev) => ({ ...prev, [v.id]: "" }));
      pushToast({ kind: "success", text: t("iv-vehicle-odometer-saved", { name: v.nickname }) });
      await onDataUpdated();
    } catch (err) {
      if (mountedRef.current && lockEpochRef.current === startEpoch) handleError(err);
    } finally {
      if (mountedRef.current && lockEpochRef.current === startEpoch) setBusyVehicleId(null);
    }
  };

  const handleToggleVehicleCountsNw = async (v: VehicleRowDto) => {
    const startEpoch = lockEpochRef.current;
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
      if (!mountedRef.current || lockEpochRef.current !== startEpoch) return;
      await onDataUpdated();
      if (!mountedRef.current || lockEpochRef.current !== startEpoch) return;
      pushToast({ kind: "success", text: t("iv-vehicle-updated", { name: v.nickname }) });
    } catch (err) {
      if (mountedRef.current && lockEpochRef.current === startEpoch) handleError(err);
    } finally {
      if (mountedRef.current && lockEpochRef.current === startEpoch) setBusyVehicleId(null);
    }
  };

  const handleSaveWarranties = async (v: VehicleRowDto) => {
    const rows = warrantyDrafts[v.id] ?? [];
    const warranties = [];
    for (const w of rows) {
      if (w.name.trim().length === 0) continue;
      const parsedMileageCap = parseOptionalInt(w.mileage_cap, 0, Number.MAX_SAFE_INTEGER);
      if (parsedMileageCap === "INVALID") {
        setBanner({ kind: "error", text: formatError("invalid_constraint") });
        return;
      }
      warranties.push({
        name: w.name.trim(),
        end_date: w.end_date.trim() || null,
        mileage_cap: parsedMileageCap,
        notes: w.notes.trim() || null,
      });
    }
    const startEpoch = lockEpochRef.current;
    setBusyVehicleId(v.id);
    setBanner(null);
    try {
      await client.setVehicleWarranties({ vehicle_id: v.id, warranties });
      if (!mountedRef.current || lockEpochRef.current !== startEpoch) return;
      setWarrantyDrafts((prev) => {
        const next = { ...prev };
        delete next[v.id];
        return next;
      });
      pushToast({ kind: "success", text: t("iv-vehicle-warranty-saved", { name: v.nickname }) });
      await onDataUpdated();
    } catch (err) {
      if (mountedRef.current && lockEpochRef.current === startEpoch) handleError(err);
    } finally {
      if (mountedRef.current && lockEpochRef.current === startEpoch) setBusyVehicleId(null);
    }
  };

  const handleDeleteVehicle = async (id: number) => {
    if (deletingVehicleIdsRef.current.has(id)) return;
    const startEpoch = lockEpochRef.current;
    const target = vehicles.find((v) => v.id === id);
    deletingVehicleIdsRef.current.add(id);
    try {
      if (
        !(await confirm({
          message: target
            ? t("confirm-delete-named-prompt", { name: target.nickname })
            : t("confirm-delete-prompt"),
          confirmBeforeDelete,
        }))
      ) {
        return;
      }
      if (!mountedRef.current || lockEpochRef.current !== startEpoch) return;
      setBanner(null);
      try {
        await client.deleteVehicle(id);
        if (!mountedRef.current || lockEpochRef.current !== startEpoch) return;
        if (editingVehicleId === id) resetVehicleForm();
        pushToast({ kind: "success", text: t("iv-vehicle-deleted") });
        await onDataUpdated();
      } catch (err) {
        if (mountedRef.current && lockEpochRef.current === startEpoch) handleError(err);
      }
    } finally {
      deletingVehicleIdsRef.current.delete(id);
    }
  };

  const formatMiles = (miles: number): string => formatInteger(locale, miles);

  const propFooter = useMemo(() => {
    if (effectivePropertiesStatus === "closed") {
      return {
        visible_value_total_minor: "0",
        visible_linked_loan_total_minor: "0",
        visible_equity_total_minor: "0",
        household_value_total_minor: propertiesView.footer.household_value_total_minor,
        visible_excluded_count: 0,
        household_excluded_count: propertiesView.footer.household_excluded_count,
      };
    }
    if (selectedPersonId === null && !hasIgnoredPeople) {
      return propertiesView.footer;
    }
    let valueSum = 0n;
    let loanSum = 0n;
    let equitySum = 0n;
    let excludedCount = 0;
    for (const prop of displayedProperties) {
      const val = prop.value_minor != null ? parseStrictBigInt(prop.value_minor) : null;
      if (val === null) {
        excludedCount += 1;
      } else {
        valueSum += val;
      }
      const loan =
        prop.linked_loan_balance_minor != null
          ? parseStrictBigInt(prop.linked_loan_balance_minor)
          : null;
      if (loan !== null) {
        loanSum += loan;
      }
      const eq =
        prop.equity_minor != null
          ? parseStrictBigInt(prop.equity_minor)
          : val !== null
            ? val - (loan ?? 0n)
            : null;
      if (eq !== null) {
        equitySum += eq;
      }
    }
    return {
      visible_value_total_minor: valueSum.toString(),
      visible_linked_loan_total_minor: loanSum.toString(),
      visible_equity_total_minor: equitySum.toString(),
      household_value_total_minor: propertiesView.footer.household_value_total_minor,
      visible_excluded_count: excludedCount,
      household_excluded_count: propertiesView.footer.household_excluded_count,
    };
  }, [displayedProperties, effectivePropertiesStatus, propertiesView.footer, selectedPersonId, hasIgnoredPeople]);
  const propSnapshot = propertiesView.snapshot;
  const activeTabLabel = t(tab === "property" ? "lp-tab-property" : tab === "vehicles" ? "iv-tab-vehicles" : "lp-tab-loans");

  useReportGlobalPersonCounts(activeTabBeforePersonCount, activeTabPersonCounts);

  const vehicleForm = (
    <aside className="quotes-panel" data-testid="vehicle-form-panel">
            <CollapsibleFormCard
              title={
                editingVehicleId !== null ? t("iv-vehicle-edit-title") : t("iv-vehicle-add-title")
              }
              toggleLabel={vehFormExpanded ? t("lp-form-hide") : t("lp-veh-add-toggle")}
              badgeText={editingVehicleId !== null ? t("collapsible-editing-badge") : undefined}
              expanded={vehFormExpanded}
              onExpandedChange={handleVehFormExpandedChange}
              testId="vehicle-form-card"
              toggleTestId="toggle-add-vehicle-form"
              lockEpoch={lockEpoch}
              autoFocusFirstInput={true}
              focusRequestKey={editingVehicleId !== null ? vehEditFocusSeq : 0}
            >
              {activePeople.length === 0 ? (
                <div className="field-hint">{t("dialog-account-need-person")}</div>
              ) : (
                <LedgerWriteForm className="form-grid" onSubmit={(e) => void handleSubmitVehicle(e)}>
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
                    <div className="field">
                      <label className="field-label" htmlFor="lp-veh-vin-input">{t("iv-vehicle-vin-input")}</label>
                      <PasswordInput
                        id="lp-veh-vin-input"
                        showCapsLock={false}
                        autoComplete="off"
                        inputClassName="mono-num"
                        ariaLabel={t("iv-vehicle-vin-input")}
                        disabled={vehFormBusy}
                        lockEpoch={lockEpoch}
                        value={vehVin}
                        onChange={(next) => {
                          setVehVin(next);
                          setVehClearVin(false);
                        }}
                      />
                    </div>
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

                  <div className="form-grid-2">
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

                  <label className="checkbox-field checkbox-field--center">
                    <input
                      type="checkbox"
                      checked={vehCountsNw}
                      onChange={(e) => setVehCountsNw(e.target.checked)}
                    />
                    <span>{t("iv-vehicle-counts-nw")}</span>
                  </label>

                  <label className="checkbox-field checkbox-field--center">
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

                  <div className="btn-row">
                    {editingVehicleId !== null && (
                      <button
                        type="button"
                        className="btn-sm btn-subtle"
                        disabled={vehFormBusy}
                        onClick={() => {
                          resetVehicleForm();
                          if (vehicles.length > 0) {
                            setVehFormOverride({ epoch: lockEpoch, open: false });
                          }
                        }}
                      >
                        {t("dialog-cancel")}
                      </button>
                    )}
                    <button
                      type="submit"
                      className="btn-primary btn-sm"
                      disabled={vehFormBusy || !vehNickname.trim()}
                      aria-busy={vehFormBusy || undefined}
                    >
                      {t("dialog-save")}
                    </button>
                  </div>
                </LedgerWriteForm>
              )}
            </CollapsibleFormCard>
          </aside>
  );

  const propertyForm = (
    <aside className="quotes-panel" data-testid="property-form-panel">
              <CollapsibleFormCard
                title={
                  editingPropId !== null ? t("lp-prop-edit-title") : t("lp-prop-add-title")
                }
                toggleLabel={propFormExpanded ? t("lp-form-hide") : t("lp-prop-add-toggle")}
                badgeText={editingPropId !== null ? t("collapsible-editing-badge") : undefined}
                expanded={propFormExpanded}
                onExpandedChange={handlePropFormExpandedChange}
                testId="property-form-card"
                toggleTestId="toggle-add-property-form"
                lockEpoch={lockEpoch}
                autoFocusFirstInput={true}
                focusRequestKey={editingPropId !== null ? propEditFocusSeq : 0}
              >
                {activePeople.length === 0 ? (
                  <div className="field-hint">{t("dialog-account-need-person")}</div>
                ) : (
                  <LedgerWriteForm className="form-grid" onSubmit={(e) => void handleSubmitProperty(e)}>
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
                      <div className="field">
                        <label className="field-label" htmlFor="lp-prop-acquired-on">{t("lp-prop-acquired-on")}</label>
                        <DateInputWithToday
                          id="lp-prop-acquired-on"
                          today={today}
                          disabled={propFormBusy}
                          ariaLabel={t("lp-prop-acquired-on")}
                          value={acquiredOn}
                          onChange={setAcquiredOn}
                        />
                      </div>
                      <div className="field">
                        <label className="field-label" htmlFor="lp-prop-closed-on">{t("lp-prop-closed-on")}</label>
                        <DateInputWithToday
                          id="lp-prop-closed-on"
                          today={today}
                          disabled={propFormBusy}
                          ariaLabel={t("lp-prop-closed-on")}
                          value={closedOn}
                          onChange={setClosedOn}
                        />
                      </div>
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
                      {editingPropId !== null && (
                        <button
                          type="button"
                          className="btn-sm btn-subtle"
                          disabled={propFormBusy}
                          onClick={() => {
                            resetPropertyForm();
                            if (propertiesView.rows.length > 0) {
                              setPropFormOverride({ epoch: lockEpoch, open: false });
                            }
                          }}
                        >
                          {t("dialog-cancel")}
                        </button>
                      )}
                      <button
                        type="submit"
                        className="btn-primary btn-sm"
                        disabled={propFormBusy || !nickname.trim()}
                        aria-busy={propFormBusy || undefined}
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
    <section className="screen-shell screen-shell--fixed" data-testid="assets-property-screen">
      <ScreenHeader
        collapsible
        compactSummary={
          <>
            <span className="tag-badge">{activeTabLabel}</span>
            {selectedPersonName && <span className="tag-badge">{selectedPersonName}</span>}
            <span className="tag-badge">{t("register-row-count", { count: activeTabDisplayedCount })}</span>
            <HeaderSummaryAmount
              label={t(tab === "property" ? "assets-kpi-properties" : tab === "vehicles" ? "assets-kpi-vehicles" : "assets-kpi-loans")}
              getMinor={() => {
                const metrics = computeAssetsPropertyKpiMetrics(
                  displayedProperties, displayedVehicles, displayedLoans, reportingCurrency,
                );
                return tab === "property" ? metrics.propertiesValueMinor
                  : tab === "vehicles" ? metrics.vehiclesValueMinor : metrics.totalLoansMinor;
              }}
              currency={reportingCurrency}
              scale={reportingScale}
              maskAmounts={maskAmounts}
            />
          </>
        }
        title={t("lp-title")}
        subtitle={t("lp-subtitle")}
        actions={
          <div className="row-wrap">
            <TabBar
              ariaLabel={t("lp-title")}
              activeTab={tab}
              tabs={[
                {
                  id: "property" as const,
                  label: t("lp-tab-property"),
                  count: displayedProperties.length,
                  testId: "lp-tab-property",
                },
                {
                  id: "vehicles" as const,
                  label: t("iv-tab-vehicles"),
                  count: displayedVehicles.length,
                  testId: "lp-tab-vehicles",
                },
                {
                  id: "loans" as const,
                  label: t("lp-tab-loans"),
                  count: displayedLoans.length,
                  testId: "lp-tab-loans",
                },
              ]}
              onSelect={setTab}
            />
            {onChangeViewMode && (
              <ViewModeToggle
                mode={viewMode}
                onChange={onChangeViewMode}
                testId="assets-property-view-mode"
              />
            )}
          </div>
        }
      />

      <CollapsibleHeaderSection>
        {!globalPersonFilter?.hideLocalPersonFilter && activePeople.length > 0 && (
          <div className="screen-filter-bar" data-testid="assets-person-filter-bar">
            <PersonFilterBar
              people={activePeople}
              selectedPersonId={selectedPersonId}
              allLabel={t("register-person-all")}
              ariaLabel={t("nav-people")}
              toggleOffOnReselect={true}
              chipDataAttr="person"
              testId="assets-person-filter"
              totalCount={activeTabBeforePersonCount}
              countsByPersonId={activeTabPersonCounts}
              onSelectPerson={setSelectedPersonId}
            />
          </div>
        )}

        <AssetsPropertyKpiStrip
          properties={displayedProperties}
          vehicles={displayedVehicles}
          loans={displayedLoans}
          reportingCurrency={reportingCurrency}
          reportingScale={reportingScale}
          maskAmounts={maskAmounts}
        />

        {tab === "property" && <div className="field-hint">{t("lp-equity-note")}</div>}
      </CollapsibleHeaderSection>

      <StatusBanner
        banner={banner}
        onDismiss={() => setBanner(null)}
        manualRefreshVersion={manualRefreshVersion}
        testId="lp-banner"
      />

      {viewMode === "spreadsheet" ? (
        <>
          <CollapsibleHeaderSection>
            {tab === "loans" && (
              <>
                <div className="screen-filter-bar">
                  <StatusFilterBar
                    value={effectiveLoansStatus}
                    onChange={handleLoansStatusChange}
                    counts={loansStatusCounts}
                    testId="loans-status-filter"
                  />
                  {onToggleShowZeroBalances && (
                    <HideZeroToggleChip
                      showZeroBalances={showZeroBalances}
                      onToggle={onToggleShowZeroBalances}
                      hiddenZeroCount={hiddenZeroLoansCount}
                      testId="loans-hide-zero-chip"
                    />
                  )}
                  <span className="tag-badge" data-testid="loans-row-count">
                    {t("register-row-count", { count: displayedLoans.length })}
                  </span>
                </div>
                <LoansSummaryBar
                  loans={displayedLoans}
                  reportingCurrency={reportingCurrency}
                  reportingScale={reportingScale}
                  maskAmounts={maskAmounts}
                />
              </>
            )}
            {tab === "property" && (
              <div className="screen-filter-bar">
                <StatusFilterBar
                  value={effectivePropertiesStatus}
                  onChange={handlePropertiesStatusChange}
                  counts={propertiesStatusCounts}
                  testId="properties-status-filter"
                />
                <span className="tag-badge" data-testid="properties-row-count">
                  {t("register-row-count", { count: displayedProperties.length })}
                </span>
              </div>
            )}
          </CollapsibleHeaderSection>
          <div className={tab === "loans" ? "nw-scroll"
            : (tab === "property" ? propFormExpanded : vehFormExpanded) ? "investments-layout"
              : "investments-layout investments-layout--form-collapsed"}>
          {showPersonEmptyState ? (
            <EmptyState
              variant="filtered"
              testId="assets-person-empty"
              message={personEmptyMessage}
              actionLabel={t("lp-filter-clear")}
              onAction={() => setSelectedPersonId(null)}
              actionTestId="assets-clear-person-filter"
            />
          ) : (
            <div className="nw-scroll" data-testid="assets-property-spreadsheet-wrap">
              <AssetsPropertySpreadsheet
                onOpenLogin={handleOpenLogin}
                onUpdateLoginUrl={(row, nextUrl) =>
                  saveInlineAccountLoginUrl({ client, onDataUpdated, onLockedError }, row, nextUrl)
                }
                client={client}
                tab={tab === "property" ? "properties" : tab}
                properties={displayedProperties}
                vehicles={displayedVehicles}
                loans={displayedLoans}
                emptyMessage={tab === "loans" && loansView.rows.length === 0 ? t("lp-loans-empty")
                  : tab === "vehicles" && vehicles.length === 0 ? t("iv-vehicles-empty")
                    : tab === "property" && propertiesView.rows.length === 0 ? t("lp-prop-empty") : undefined}
                today={today}
                reportingCurrency={reportingCurrency}
                reportingScale={reportingScale}
                maskAmounts={maskAmounts}
                lockEpoch={lockEpoch}
                enterAdvancesRow={enterAdvancesRow}
                showZeroBalances={tab === "loans" ? showZeroBalances : true}
                onDataUpdated={onDataUpdated}
                onLockedError={onLockedError}
                onBanner={setBanner}
                onEditProperty={startEditProperty}
                onEditVehicle={startEditVehicle}
                onDeleteVehicle={(veh) => handleDeleteVehicle(veh.id)}
                onSelectLoanRow={onSelectRow}
              />
            </div>
          )}
            {tab === "property" && propertyForm}
            {tab === "vehicles" && vehicleForm}
          </div>
          {tab === "loans" && (
            <FooterAndSnapshot
              footer={effectiveLoansFooter}
              snapshot={loansView.snapshot}
              rows={loanAccountRows}
              reportingCurrency={reportingCurrency}
              reportingScale={reportingScale}
              isFiltered={true}
              today={today}
            />
          )}
        </>
      ) : tab === "vehicles" ? (
        <div
          className={
            vehFormExpanded
              ? "investments-layout"
              : "investments-layout investments-layout--form-collapsed"
          }
        >
          {/* Vehicles list */}
          <section
            className="investments-list"
            aria-label={t("iv-tab-vehicles")}
            data-testid="vehicles-list"
          >
            {displayedVehicles.length === 0 ? (
              showPersonEmptyState ? (
                <EmptyState
                  variant="filtered"
                  testId="assets-person-empty"
                  message={personEmptyMessage}
                  actionLabel={t("lp-filter-clear")}
                  onAction={() => setSelectedPersonId(null)}
                  actionTestId="assets-clear-person-filter"
                />
              ) : (
                <EmptyState message={t("iv-vehicles-empty")} />
              )
            ) : (
              displayedVehicles.map((v) => {
                const cardStyle = {
                  "--row-owner-accent": v.owner_color || "var(--accent)",
                } as CSSProperties;
                const vinSecretReq = { entity: "vehicle" as const, id: v.id, field: "vin" };
                const isBusy =
                  busyVehicleId === v.id ||
                  (valuationBusy && valuation?.kind === "vehicle" && valuation.id === v.id);
                const warDrafts = warrantyDrafts[v.id] ?? [];

                return (
                  <article
                    key={v.id}
                    className="inv-card"
                    style={cardStyle}
                    data-testid={`vehicle-row-${v.id}`}
                    data-search-record={`vehicle:${v.id}`}
                    onContextMenu={(e) =>
                      openContextMenu(e, [
                        {
                          id: "edit",
                          requiresWrite: true,
                          label: t("ctx-edit"),
                          onSelect: () => startEditVehicle(v),
                        },
                        {
                          id: "copy",
                          label: t("ctx-copy"),
                          onSelect: () => {
                            void copyPlainText(
                              maskAmounts
                                ? v.nickname
                                : `${v.nickname}: ${formatMoney(v.value_minor, reportingCurrency, reportingScale)}`,
                            );
                          },
                        },
                        { id: "div-del", kind: "divider" },
                        {
                          id: "delete",
                          requiresWrite: true,
                          label: t("ctx-delete"),
                          danger: true,
                          disabled: isBusy,
                          onSelect: () => handleDeleteVehicle(v.id),
                        },
                      ])
                    }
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

                      <div className="btn-row">
                        <LedgerWriteButton
                          type="button"
                          className="btn-sm"
                          disabled={isBusy}
                          onClick={() => void handleToggleVehicleCountsNw(v)}
                        >
                          {t("iv-vehicle-counts-nw")}
                        </LedgerWriteButton>
                        <LedgerWriteButton type="button" className="btn-sm" onClick={() => startEditVehicle(v)}>
                          {t("lp-prop-edit-btn")}
                        </LedgerWriteButton>
                        <LedgerWriteButton
                          type="button"
                          className="btn-sm btn-subtle"
                          aria-expanded={valuation?.kind === "vehicle" && valuation.id === v.id}
                          onClick={(e) => openValuation("vehicle", v, e.currentTarget)}
                        >
                          {t("lp-update-value")}
                        </LedgerWriteButton>
                        <LedgerWriteButton
                          type="button"
                          className="btn-sm btn-danger"
                          onClick={() => void handleDeleteVehicle(v.id)}
                        >
                          {t("ret-benefits-delete")}
                        </LedgerWriteButton>
                      </div>
                    </div>

                    <div className="inv-amounts-row">
                      <div className="metric-item" data-testid={`vehicle-odometer-${v.id}`}>
                        <span className="metric-label">{t("iv-vehicle-odometer-title")}</span>
                        <span className="mono-num text-strong">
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
                        <MaskedMoneyValue
                          valueMinor={v.value_minor}
                          currency={reportingCurrency}
                          scale={reportingScale}
                          maskAmounts={maskAmounts}
                          className="mono-num text-strong"
                        />
                      </div>

                      <div className="metric-item">
                        <span className="metric-label">{t("col-owners")}</span>
                        <span>{v.owner_name}</span>
                      </div>
                    </div>

                    {/* Secret VIN */}
                    <SecretFieldControl
                      layout="stacked"
                      borderedTop={true}
                      label={t("iv-vehicle-vin")}
                      metaHint={v.vin_last ? `(${v.vin_last})` : undefined}
                      hasSecret={v.has_vin}
                      isRevealed={secretActions.isRevealed(vinSecretReq)}
                      revealedValue={secretActions.getValue(vinSecretReq)}
                      emptyText={t("balance-unknown-dash")}
                      valueTestId={`vehicle-vin-${v.id}`}
                      revealBusy={secretActions.isRevealBusy(vinSecretReq)}
                      copyBusy={secretActions.isCopyBusy(vinSecretReq)}
                      copiedSecondsLeft={secretActions.copiedSecondsLeftFor(vinSecretReq)}
                      revealedSecondsLeft={secretActions.revealedSecondsLeftFor(vinSecretReq)}
                      onToggleReveal={() => void secretActions.toggleReveal(vinSecretReq)}
                      onCopy={() => void secretActions.copySecret(vinSecretReq)}
                    />

                    {/* Odometer quick actions */}
                    <div className="inv-detail-editor">
                      <LedgerWriteInput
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
                      <LedgerWriteInput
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
                      <LedgerWriteButton
                        type="button"
                        className="btn-sm"
                        disabled={isBusy}
                        onClick={() => void handleAddOdometer(v)}
                      >
                        {t("iv-vehicle-odometer-add")}
                      </LedgerWriteButton>

                    </div>

                    {renderValuation("vehicle", v)}

                    {/* Warranties Section */}
                    <div className="card-subsection">
                      <div className="secret-row">
                        <strong>{t("iv-vehicle-warranties-title")}</strong>
                        <div className="btn-row">
                          <LedgerWriteButton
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
                          </LedgerWriteButton>
                          <LedgerWriteButton
                            type="button"
                            className="btn-primary btn-sm"
                            disabled={isBusy}
                            onClick={() => void handleSaveWarranties(v)}
                          >
                            {t("iv-vehicle-warranty-save")}
                          </LedgerWriteButton>
                        </div>
                      </div>

                      {v.warranties.length > 0 && (
                        <div
                          className="vehicle-warranty-list"
                          data-testid={`vehicle-warranties-summary-${v.id}`}
                        >
                          {v.warranties.map((w) => (
                            <div
                              key={w.id}
                              className="vehicle-warranty-item"
                              data-testid={`vehicle-warranty-item-${v.id}-${w.id}`}
                            >
                              <div className="vehicle-warranty-item-header">
                                <span className="tag-badge">
                                  {w.name}
                                  {w.end_date ? ` · ${formatDate(w.end_date)}` : ""}
                                  {w.remaining_miles != null
                                    ? ` · ${t("iv-vehicle-warranty-remaining", { miles: formatMiles(w.remaining_miles) })}`
                                    : ""}
                                </span>
                              </div>
                              <VehicleWarrantyTelemetry
                                warrantyName={w.name}
                                odometerMiles={v.current_odometer_miles ?? null}
                                warrantyMiles={w.mileage_cap ?? null}
                                warrantyEndsOn={w.end_date ?? null}
                                today={today}
                                testIdPrefix={`vehicle-warranty-${v.id}-${w.id}`}
                              />
                            </div>
                          ))}
                        </div>
                      )}

                      {warDrafts.length === 0 ? (
                        <div className="field-hint">{t("iv-vehicle-warranties-empty")}</div>
                      ) : (
                        warDrafts.map((w, idx) => (
                          <div key={idx} className="quotes-form-inline">
                            <LedgerWriteInput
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
                            <DateInputWithToday
                              today={today}
                              disabled={readOnly || isBusy}
                              ariaLabel={`${v.nickname} ${t("iv-vehicle-warranty-end")} ${idx + 1}`}
                              value={w.end_date}
                              onChange={(next) =>
                                setWarrantyDrafts((prev) => {
                                  const list = [...(prev[v.id] ?? [])];
                                  list[idx] = { ...w, end_date: next };
                                  return { ...prev, [v.id]: list };
                                })
                              }
                            />
                            <LedgerWriteInput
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
                            <LedgerWriteButton
                              type="button"
                              className="btn-sm btn-subtle"
                              onClick={() =>
                                setWarrantyDrafts((prev) => ({
                                  ...prev,
                                  [v.id]: (prev[v.id] ?? []).filter((_, i) => i !== idx),
                                }))
                              }
                            >
                              {t("ret-beneficiary-remove")}
                            </LedgerWriteButton>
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
          {vehicleForm}
        </div>
      ) : tab === "loans" ? (
        <>
          <CollapsibleHeaderSection>
            <div className="screen-filter-bar">
              <StatusFilterBar
                value={effectiveLoansStatus}
                onChange={handleLoansStatusChange}
                counts={loansStatusCounts}
                testId="loans-status-filter"
              />
              {onToggleShowZeroBalances && (
                <HideZeroToggleChip
                  showZeroBalances={showZeroBalances}
                  onToggle={onToggleShowZeroBalances}
                  hiddenZeroCount={hiddenZeroLoansCount}
                  testId="loans-hide-zero-chip"
                />
              )}
              <span className="tag-badge" data-testid="loans-row-count">
                {t("register-row-count", { count: displayedLoans.length })}
              </span>
            </div>

            <LoansSummaryBar
              loans={displayedLoans}
              reportingCurrency={reportingCurrency}
              reportingScale={reportingScale}
              maskAmounts={maskAmounts}
            />
          </CollapsibleHeaderSection>

          <div
            className={
              loanFormExpanded
                ? "investments-layout"
                : "investments-layout investments-layout--form-collapsed"
            }
          >
            <section
              className="investments-list"
              aria-label={t("lp-tab-loans")}
              data-testid="loans-list"
            >
            {displayedLoans.length === 0 ? (
              showPersonEmptyState ? (
                <EmptyState
                  variant="filtered"
                  testId="assets-person-empty"
                  message={personEmptyMessage}
                  actionLabel={t("lp-filter-clear")}
                  onAction={() => setSelectedPersonId(null)}
                  actionTestId="assets-clear-person-filter"
                />
              ) : (
                <EmptyState
                  variant={effectiveLoansStatus === "closed" ? "filtered" : "default"}
                  message={
                    effectiveLoansStatus === "closed"
                      ? t("status-filter-empty-closed")
                      : t("lp-loans-empty")
                  }
                  actionLabel={
                    effectiveLoansStatus === "closed"
                      ? t("sub-filter-show-all")
                      : !readOnly && onAddAccount
                        ? t("nav-add-account")
                        : undefined
                  }
                  onAction={
                    effectiveLoansStatus === "closed"
                      ? () => handleLoansStatusChange("all")
                      : !readOnly
                        ? onAddAccount
                        : undefined
                  }
                />
              )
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
                          onOpenLogin: (url) => openInlineLoginUrl(ctx, url),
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
                        <Last4CopyPill
                          last4={acct.last4}
                          fullNumber={acct.account_number}
                          privacyMode={maskAmounts}
                          accountName={acct.name}
                          lockEpoch={lockEpoch}
                        />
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

                    {acct.login_url && (
                      <button
                        type="button"
                        className="btn-sm"
                        onClick={() => void handleOpenLogin(acct.login_url!)}
                      >
                        {t("register-open-login")}
                      </button>
                    )}

                    <LoanRowChips
                      loan={item}
                      maskAmounts={maskAmounts}
                      testIdPrefix={`loan-chips-${acct.id}`}
                    />

                    <div className="inv-amounts-row">
                      <div className="metric-item">
                        <span className="metric-label">{t("col-balance")}</span>
                        <MaskedMoneyValue
                          valueMinor={acct.balance_minor}
                          currency={acct.currency}
                          scale={scale}
                          maskAmounts={maskAmounts}
                          className="text-strong"
                        />
                      </div>

                      {acct.due_day != null && (
                        <div className="metric-item" data-testid={`loan-due-metric-${acct.id}`}>
                          <span className="metric-label">{t("loan-due-day-label")}</span>
                          <span className="loan-schedule-inline">
                            <span className="mono-num">
                              {t("loan-due-day-value", { day: acct.due_day })}
                            </span>
                            <LoanDueCountdownPill
                              dueDay={acct.due_day}
                              today={today}
                              closed={isClosed}
                              testId={`loan-due-pill-${acct.id}`}
                            />
                          </span>
                        </div>
                      )}

                      {item.payoff_target_date && (
                        <div className="metric-item" data-testid={`loan-maturity-metric-${acct.id}`}>
                          <span className="metric-label">{t("loan-maturity-label")}</span>
                          <span className="loan-schedule-inline">
                            <span className="mono-num">
                              {formatDate(item.payoff_target_date)}
                            </span>
                            <LoanMaturityCountdownPill
                              maturityDate={item.payoff_target_date}
                              today={today}
                              closed={isClosed}
                              testId={`loan-maturity-pill-${acct.id}`}
                            />
                          </span>
                        </div>
                      )}

                      <div className="quotes-form-inline">
                        <LedgerWriteInput
                          type="text"
                          inputMode="decimal"
                          className={maskAmounts ? "mono-num amount-masked" : "mono-num"}
                          style={{ width: "145px" }}
                          aria-label={`${acct.name} ${t("col-balance")}`}
                          placeholder={
                            noPeekInput.isHidden(`loan-bal-${acct.id}`) ? "••••" : undefined
                          }
                          value={
                            noPeekInput.isHidden(`loan-bal-${acct.id}`)
                              ? ""
                              : (loanBalanceDrafts[acct.id] ?? "")
                          }
                          disabled={isBusy}
                          onChange={(e) => {
                            noPeekInput.markEdited(`loan-bal-${acct.id}`);
                            if (!loanBalanceBases.current.has(acct.id)) {
                              loanBalanceBases.current.set(acct.id, acct);
                            }
                            const value = e.target.value;
                            setLoanBalanceDrafts((prev) => ({ ...prev, [acct.id]: value }));
                          }}
                        />
                        <LedgerWriteButton
                          type="button"
                          className="btn-primary btn-sm"
                          disabled={
                            isBusy ||
                            noPeekInput.isHidden(`loan-bal-${acct.id}`) ||
                            !loanBalanceBases.current.has(acct.id)
                          }
                          onClick={() => void handleSaveLoanBalance(item)}
                        >
                          {t("review-save")}
                        </LedgerWriteButton>
                      </div>
                    </div>

                    {draft && (
                      <div className="inv-detail-editor">
                        <label className="field" style={{ width: "110px" }}>
                          <span className="field-label">{t("lp-loan-rate")}</span>
                          <LedgerWriteInput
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
                          <LedgerWriteInput
                            type="text"
                            inputMode="decimal"
                            className={maskAmounts ? "mono-num amount-masked" : "mono-num"}
                            aria-label={`${acct.name} ${t("lp-loan-payment")}`}
                            placeholder={
                              noPeekInput.isHidden(`loan-pay-${acct.id}`) ? "••••" : undefined
                            }
                            value={
                              noPeekInput.isHidden(`loan-pay-${acct.id}`) ? "" : draft.payment_amount
                            }
                            disabled={isBusy}
                            onChange={(e) => {
                              noPeekInput.markEdited(`loan-pay-${acct.id}`);
                              setLoanDetailDrafts((prev) => ({
                                ...prev,
                                [acct.id]: { ...draft, payment_amount: e.target.value },
                              }));
                            }}
                          />
                        </label>

                        <label className="field">
                          <span className="field-label">{t("lp-loan-cadence")}</span>
                          <LedgerWriteSelect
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
                          </LedgerWriteSelect>
                        </label>

                        <div className="field">
                          <label className="field-label" htmlFor={`lp-loan-next-due-${acct.id}`}>{t("lp-loan-next-due")}</label>
                          <DateInputWithToday
                            id={`lp-loan-next-due-${acct.id}`}
                            today={today}
                            ariaLabel={`${acct.name} ${t("lp-loan-next-due")}`}
                            value={draft.next_due_on}
                            disabled={readOnly || isBusy}
                            onChange={(next) =>
                              setLoanDetailDrafts((prev) => ({
                                ...prev,
                                [acct.id]: { ...draft, next_due_on: next },
                              }))
                            }
                          />
                        </div>

                        <label className="field" style={{ width: "130px" }}>
                          <span className="field-label">{t("lp-loan-original")}</span>
                          <LedgerWriteInput
                            type="text"
                            inputMode="decimal"
                            className={maskAmounts ? "mono-num amount-masked" : "mono-num"}
                            aria-label={`${acct.name} ${t("lp-loan-original")}`}
                            placeholder={
                              noPeekInput.isHidden(`loan-orig-${acct.id}`) ? "••••" : undefined
                            }
                            value={
                              noPeekInput.isHidden(`loan-orig-${acct.id}`)
                                ? ""
                                : draft.original_amount
                            }
                            disabled={isBusy}
                            onChange={(e) => {
                              noPeekInput.markEdited(`loan-orig-${acct.id}`);
                              setLoanDetailDrafts((prev) => ({
                                ...prev,
                                [acct.id]: { ...draft, original_amount: e.target.value },
                              }));
                            }}
                          />
                        </label>

                        <label className="field" style={{ width: "130px" }}>
                          <span className="field-label">{t("lp-loan-payoff-amount")}</span>
                          <LedgerWriteInput
                            type="text"
                            inputMode="decimal"
                            className={maskAmounts ? "mono-num amount-masked" : "mono-num"}
                            aria-label={`${acct.name} ${t("lp-loan-payoff-amount")}`}
                            placeholder={
                              noPeekInput.isHidden(`loan-payoff-${acct.id}`) ? "••••" : undefined
                            }
                            value={
                              noPeekInput.isHidden(`loan-payoff-${acct.id}`)
                                ? ""
                                : draft.payoff_payment_amount
                            }
                            disabled={isBusy}
                            onChange={(e) => {
                              noPeekInput.markEdited(`loan-payoff-${acct.id}`);
                              setLoanDetailDrafts((prev) => ({
                                ...prev,
                                [acct.id]: { ...draft, payoff_payment_amount: e.target.value },
                              }));
                            }}
                          />
                        </label>

                        <label className="field">
                          <span className="field-label">{t("lp-loan-payoff-cadence")}</span>
                          <LedgerWriteSelect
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
                          </LedgerWriteSelect>
                        </label>

                        <div className="field">
                          <label className="field-label" htmlFor={`lp-loan-payoff-target-${acct.id}`}>{t("lp-loan-payoff-target")}</label>
                          <DateInputWithToday
                            id={`lp-loan-payoff-target-${acct.id}`}
                            today={today}
                            ariaLabel={`${acct.name} ${t("lp-loan-payoff-target")}`}
                            value={draft.payoff_target_date}
                            disabled={readOnly || isBusy}
                            onChange={(next) =>
                              setLoanDetailDrafts((prev) => ({
                                ...prev,
                                [acct.id]: { ...draft, payoff_target_date: next },
                              }))
                            }
                          />
                        </div>

                        <label className="field">
                          <span className="field-label">{t("lp-loan-linked-property")}</span>
                          <LedgerWriteSelect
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
                          </LedgerWriteSelect>
                        </label>

                        <LedgerWriteButton
                          type="button"
                          className="btn-primary btn-sm"
                          disabled={isBusy}
                          onClick={() => void handleSaveLoanDetail(item)}
                        >
                          {t("lp-loan-save-detail")}
                        </LedgerWriteButton>
                      </div>
                    )}
                  </article>
                );
              })
            )}
            </section>

            {/* Right: Add Loan Form */}
            <aside className="quotes-panel" data-testid="loan-form-panel">
              <CollapsibleFormCard
                title={t("lp-loan-add-title")}
                toggleLabel={loanFormExpanded ? t("lp-form-hide") : t("lp-loan-add-toggle")}
                expanded={loanFormExpanded}
                onExpandedChange={handleLoanFormExpandedChange}
                testId="loan-form-card"
                toggleTestId="toggle-add-loan-form"
                lockEpoch={lockEpoch}
                autoFocusFirstInput={true}
              >
                {activePeople.length === 0 ? (
                  <div className="field-hint">{t("dialog-account-need-person")}</div>
                ) : (
                  <LedgerWriteForm className="form-grid" onSubmit={(e) => void handleSubmitLoan(e)}>
                    <label className="field">
                      <span className="field-label">{t("lp-loan-name")}</span>
                      <input
                        type="text"
                        required
                        aria-label={t("lp-loan-name")}
                        value={loanName}
                        onChange={(e) => setLoanName(e.target.value)}
                      />
                    </label>

                    <div className="form-grid-2">
                      <label className="field">
                        <span className="field-label">{t("dialog-account-subtype")}</span>
                        <select
                          aria-label={t("dialog-account-subtype")}
                          value={loanSubtype}
                          onChange={(e) => setLoanSubtype(e.target.value)}
                        >
                          <option value="">{t("lp-loan-linked-none")}</option>
                          <option value="mortgage">{t("lp-loan-subtype-mortgage")}</option>
                          <option value="auto">{t("lp-loan-subtype-auto")}</option>
                          <option value="student">{t("lp-loan-subtype-student")}</option>
                          <option value="personal">{t("lp-loan-subtype-personal")}</option>
                          <option value="other">{t("lp-loan-subtype-other")}</option>
                        </select>
                      </label>

                      <label className="field">
                        <span className="field-label">{t("dialog-account-primary-owner")}</span>
                        <select
                          aria-label={t("dialog-account-primary-owner")}
                          value={loanOwnerId}
                          onChange={(e) => setLoanOwnerId(Number(e.target.value))}
                        >
                          {activePeople.map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.preferred_name}
                            </option>
                          ))}
                        </select>
                      </label>
                    </div>

                    <div className="form-grid-2">
                      <label className="field">
                        <span className="field-label">{t("dialog-account-currency")}</span>
                        <input
                          type="text"
                          className="mono-num"
                          maxLength={8}
                          aria-label={t("dialog-account-currency")}
                          value={loanCurrency}
                          onChange={(e) => setLoanCurrency(e.target.value)}
                        />
                      </label>

                      <label className="field">
                        <span className="field-label">{t("loan-due-day-label")}</span>
                        <input
                          type="number"
                          min={1}
                          max={31}
                          className="mono-num"
                          aria-label={t("loan-due-day-label")}
                          value={loanDueDay}
                          onChange={(e) => setLoanDueDay(e.target.value)}
                        />
                      </label>
                    </div>

                    <label className="checkbox-field checkbox-field--center">
                      <input
                        type="checkbox"
                        checked={loanBusiness}
                        onChange={(e) => {
                          setLoanBusinessTouched(true);
                          setLoanBusiness(e.target.checked);
                        }}
                      />
                      <span>{t("dialog-account-business")}</span>
                    </label>

                    <label className="field">
                      <span className="field-label">{t("detail-login-url")}</span>
                      <input
                        type="url"
                        placeholder="https://..."
                        data-testid="loan-login-url-input"
                        value={loanLoginUrl}
                        onChange={(e) => setLoanLoginUrl(e.target.value)}
                      />
                    </label>

                    <label className="field">
                      <span className="field-label">{t("col-notes")}</span>
                      <textarea
                        rows={2}
                        aria-label={t("col-notes")}
                        value={loanNotes}
                        onChange={(e) => setLoanNotes(e.target.value)}
                      />
                    </label>

                    <div className="btn-row">
                      <button
                        type="submit"
                        className="btn-primary btn-sm"
                        disabled={loanFormBusy || !loanName.trim()}
                      >
                        {t("dialog-save")}
                      </button>
                    </div>
                  </LedgerWriteForm>
                )}
              </CollapsibleFormCard>
            </aside>
          </div>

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
          <CollapsibleHeaderSection>
            <div className="screen-filter-bar">
              <StatusFilterBar
                value={effectivePropertiesStatus}
                onChange={handlePropertiesStatusChange}
                counts={propertiesStatusCounts}
                testId="properties-status-filter"
              />
              <span className="tag-badge" data-testid="properties-row-count">
                {t("register-row-count", { count: displayedProperties.length })}
              </span>
            </div>
          </CollapsibleHeaderSection>

          <div
            className={
              propFormExpanded
                ? "investments-layout"
                : "investments-layout investments-layout--form-collapsed"
            }
          >
            {/* Property Cards */}
            <section
              className="investments-list"
              aria-label={t("lp-tab-property")}
              data-testid="property-list"
            >
              {displayedProperties.length === 0 ? (
                showPersonEmptyState ? (
                  <EmptyState
                    variant="filtered"
                    testId="assets-person-empty"
                    message={personEmptyMessage}
                    actionLabel={t("lp-filter-clear")}
                    onAction={() => setSelectedPersonId(null)}
                    actionTestId="assets-clear-person-filter"
                  />
                ) : (
                  <EmptyState
                    variant={effectivePropertiesStatus === "closed" ? "filtered" : "default"}
                    message={
                      effectivePropertiesStatus === "closed"
                        ? t("status-filter-empty-closed-properties")
                        : t("lp-prop-empty")
                    }
                    actionLabel={
                      effectivePropertiesStatus === "closed" ? t("sub-filter-show-all") : undefined
                    }
                    onAction={
                      effectivePropertiesStatus === "closed"
                        ? () => handlePropertiesStatusChange("all")
                        : undefined
                    }
                  />
                )
              ) : (
                displayedProperties.map((prop) => {
                  const isClosed = isClosedOnDate(prop.closed_on, today);
                  const accentColor = prop.is_joint
                    ? "var(--color-joint-accent)"
                    : prop.primary_owner_color || "var(--accent)";
                  const cardStyle = { "--row-owner-accent": accentColor } as CSSProperties;
                  const addressParts = [
                    prop.street,
                    prop.locality,
                    prop.region,
                    prop.postal_code,
                    prop.country,
                  ].filter(Boolean);
                  const equityMetrics = computePropertyEquityAndLtv(
                    prop,
                    loansView.rows,
                    reportingCurrency,
                  );

                  return (
                    <article
                      key={prop.id}
                      className={isClosed ? "inv-card inv-card--closed" : "inv-card"}
                      style={cardStyle}
                      data-testid={`property-row-${prop.id}`}
                      data-search-record={`property:${prop.id}`}
                      onContextMenu={(e) =>
                        openContextMenu(e, [
                          {
                            id: "edit",
                            requiresWrite: true,
                            label: t("ctx-edit"),
                            onSelect: () => startEditProperty(prop),
                          },
                          {
                            id: "copy",
                            label: t("ctx-copy"),
                            onSelect: () => {
                              void copyPlainText(
                                maskAmounts
                                  ? prop.nickname
                                  : `${prop.nickname}: ${formatMoney(prop.value_minor, reportingCurrency, reportingScale)}`,
                              );
                            },
                          },
                        ])
                      }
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

                        <div className="btn-row">
                          <LedgerWriteButton type="button" className="btn-sm" onClick={() => startEditProperty(prop)}>
                            {t("lp-prop-edit-btn")}
                          </LedgerWriteButton>
                          <LedgerWriteButton
                            type="button"
                            className="btn-sm btn-subtle"
                            aria-expanded={valuation?.kind === "property" && valuation.id === prop.id}
                            onClick={(e) => openValuation("property", prop, e.currentTarget)}
                          >
                            {t("lp-update-value")}
                          </LedgerWriteButton>
                        </div>
                      </div>

                      {addressParts.length > 0 && (
                        <div className="field-hint">{addressParts.join(", ")}</div>
                      )}

                      <div className="inv-amounts-row">
                        <div className="metric-item" data-testid={`property-value-${prop.id}`}>
                          <span className="metric-label">{t("lp-prop-value-label")}</span>
                          <MaskedMoneyValue
                            valueMinor={prop.value_minor}
                            currency={reportingCurrency}
                            scale={reportingScale}
                            maskAmounts={maskAmounts}
                            className="mono-num text-strong"
                          />
                          {prop.value_as_of && (
                            <span className="field-hint">{formatDate(prop.value_as_of)}</span>
                          )}
                        </div>

                        <div className="metric-item" data-testid={`property-loan-${prop.id}`}>
                          <span className="metric-label">
                            {t("lp-prop-linked-loan-balance")}
                            {prop.linked_loan_name ? ` (${prop.linked_loan_name})` : ""}
                          </span>
                          <MaskedMoneyValue
                            valueMinor={prop.linked_loan_balance_minor}
                            currency={reportingCurrency}
                            scale={reportingScale}
                            maskAmounts={maskAmounts}
                            className="mono-num text-strong"
                          />
                        </div>

                        <div className="metric-item" data-testid={`property-equity-${prop.id}`}>
                          <span className="metric-label">{t("lp-prop-equity-label")}</span>
                          <MaskedMoneyValue
                            valueMinor={prop.equity_minor}
                            currency={reportingCurrency}
                            scale={reportingScale}
                            maskAmounts={maskAmounts}
                            className="mono-num text-strong"
                          />
                        </div>

                        <div className="metric-item">
                          <span className="metric-label">{t("col-owners")}</span>
                          <span>{prop.owner_names.join(", ")}</span>
                        </div>

                        {prop.hoa_amount_minor && (
                          <div className="metric-item">
                            <span className="metric-label">{t("lp-prop-hoa-amount")}</span>
                            <span className="mono-num">
                              <MaskedMoneyValue
                                valueMinor={prop.hoa_amount_minor}
                                currency={reportingCurrency}
                                scale={reportingScale}
                                maskAmounts={maskAmounts}
                              />{" "}
                              ({localizeCadence(prop.hoa_cadence)})
                            </span>
                          </div>
                        )}

                        {prop.property_tax_amount_minor && (
                          <div className="metric-item">
                            <span className="metric-label">{t("lp-prop-tax-amount")}</span>
                            <span className="mono-num">
                              <MaskedMoneyValue
                                valueMinor={prop.property_tax_amount_minor}
                                currency={reportingCurrency}
                                scale={reportingScale}
                                maskAmounts={maskAmounts}
                              />{" "}
                              ({localizeCadence(prop.property_tax_cadence)})
                            </span>
                          </div>
                        )}
                      </div>

                      {equityMetrics.linkedDebtMinor !== null && (
                        <PropertyEquityBar
                          estimatedValueMinor={prop.value_minor}
                          debtMinor={equityMetrics.linkedDebtMinor}
                          currency={reportingCurrency}
                          scale={reportingScale}
                          maskAmounts={maskAmounts}
                          propertyName={prop.nickname}
                          testId={`property-equity-bar-${prop.id}`}
                        />
                      )}

                      {renderValuation("property", prop)}
                    </article>
                  );
                })
              )}
            </section>

            {/* Right: Create / Edit Property Form */}
            {propertyForm}
          </div>

          {/* Dedicated Property Footer + Today's Snapshot */}
          <section className="footer-strip" data-testid="property-footer">
            <div className="footer-metrics">
              <div className="metric-item" data-testid="prop-footer-value">
                <span className="metric-label">{t("lp-prop-footer-value")}</span>
                <MaskedMoneyValue
                  valueMinor={propFooter.visible_value_total_minor}
                  currency={reportingCurrency}
                  scale={reportingScale}
                  maskAmounts={maskAmounts}
                  className="metric-value"
                />
              </div>
              <div className="metric-item" data-testid="prop-footer-loans">
                <span className="metric-label">{t("lp-prop-footer-loans")}</span>
                <MaskedMoneyValue
                  valueMinor={propFooter.visible_linked_loan_total_minor}
                  currency={reportingCurrency}
                  scale={reportingScale}
                  maskAmounts={maskAmounts}
                  className="metric-value"
                />
              </div>
              <div className="metric-item" data-testid="prop-footer-equity">
                <span className="metric-label">{t("lp-prop-footer-equity")}</span>
                <MaskedMoneyValue
                  valueMinor={propFooter.visible_equity_total_minor}
                  currency={reportingCurrency}
                  scale={reportingScale}
                  maskAmounts={maskAmounts}
                  className="metric-value"
                />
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
              maskAmounts={maskAmounts}
              reportingCurrency={reportingCurrency}
              reportingScale={reportingScale}
            />
          </section>
        </>
      )}
    </section>
  );
});
