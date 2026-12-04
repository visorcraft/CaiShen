import { LedgerWriteForm, useLedgerReadOnly } from "./LedgerWriteControls";
import { MaskedValue } from "./MaskedValue";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type FormEvent,
  type MouseEvent as ReactMouseEvent,
} from "react";
import type { ActiveScreen } from "@/hooks/appDefaults";
import { SCREEN_NAV_LABEL_KEY } from "@/hooks/appNav";
import { useI18n } from "@/i18n/I18nProvider";
import { buildAgendaNotificationLabels } from "@/i18n/fieldLabels";
import { defaultCurrencyScale, formatInteger, getCachedCollator } from "@/i18n/format";
import type { StaticMessageId } from "@/i18n/keys";
import type { CaiShenClient } from "@/ipc/client";
import { RemindersSettingsFields } from "./RemindersSettingsForm";
import type {
  AgendaItemDto,
  AgendaKind,
  AgendaSettingsDto,
  AgendaViewDto,
  NotificationSyncDto,
  PersonDto,
  SignupBonusViewDto,
  ViewMode,
} from "@/ipc/types";
import {
  AGENDA_CATEGORY_GROUPS,
  AGENDA_URGENCY_GROUPS,
  classifyAgendaCategory,
  classifyAgendaUrgency,
  computeAgendaCategoryCounts,
  computeAgendaPersonCounts,
  filterAgendaItemsByCategory,
  getVisibleAgendaCategoryGroups,
  groupAgendaItemsByUrgency,
  type AgendaCategoryCounts,
  type AgendaCategoryFilter,
  type AgendaCategoryGroup,
  type AgendaUrgencyBucket,
  type AgendaUrgencyGroup,
  type AgendaUrgencyGroupMeta,
} from "./agendaFilters";
import { copyPlainText, useContextMenu, type ContextMenuEntry } from "./ContextMenu";

export {
  AGENDA_CATEGORY_GROUPS,
  AGENDA_URGENCY_GROUPS,
  classifyAgendaCategory,
  classifyAgendaUrgency,
  computeAgendaCategoryCounts,
  computeAgendaPersonCounts,
  filterAgendaItemsByCategory,
  getVisibleAgendaCategoryGroups,
  groupAgendaItemsByUrgency,
  type AgendaCategoryCounts,
  type AgendaCategoryFilter,
  type AgendaCategoryGroup,
  type AgendaUrgencyBucket,
  type AgendaUrgencyGroup,
  type AgendaUrgencyGroupMeta,
};
import { EmptyState } from "./EmptyState";
import { bpsToEditablePercent } from "./formHelpers";
import { useGlobalPersonFilter, useReportGlobalPersonCounts } from "@/hooks/useGlobalPersonFilter";
import { PersonFilterBar } from "./PersonFilterBar";
import { CollapsibleHeaderSection, ScreenHeader, withScreenChrome } from "./ScreenHeader";
import { StatusBanner } from "./StatusBanner";
import { useToast } from "./ToastProvider";
import { TabBar } from "./TabBar";
import {
  MaskedMoneyValue,
  SortableHeader,
  SpreadsheetScrollFrame,
  SpreadsheetToolbar,
  ViewModeToggle,
  compareMinorUnits,
  compareNullableNumbers,
  compareStrings,
  useSheetSort,
} from "./spreadsheet";
import { useTableColumns, type TableColumnDef } from "./TableColumns";
import { useScreenActions } from "./useScreenActions";

const AGENDA_KINDS: readonly {
  readonly kind: AgendaKind;
  readonly labelKey: StaticMessageId;
}[] = [
  { kind: "document_expiration", labelKey: "ag-kind-document-expiration" },
  { kind: "policy_renewal", labelKey: "ag-kind-policy-renewal" },
  { kind: "warranty_date", labelKey: "ag-kind-warranty-date" },
  { kind: "warranty_mileage", labelKey: "ag-kind-warranty-mileage" },
  { kind: "promo_rate_end", labelKey: "ag-kind-promo-rate-end" },
  { kind: "signup_bonus_deadline", labelKey: "ag-kind-signup-bonus-deadline" },
  { kind: "annual_fee_due", labelKey: "ag-kind-annual-fee-due" },
  { kind: "tax_installment_due", labelKey: "ag-kind-tax-installment-due" },
  { kind: "rate_lock_end", labelKey: "ag-kind-rate-lock-end" },
  { kind: "manual_premium_due", labelKey: "ag-kind-manual-premium-due" },
  { kind: "contribution_room_90", labelKey: "ag-kind-contribution-room-90" },
  { kind: "contribution_room_100", labelKey: "ag-kind-contribution-room-100" },
];

const SPEC_DEFAULT_SETTINGS = {
  document_expiry_days: "180",
  policy_renewal_days: "45",
  warranty_days: "60",
  warranty_miles: "1000",
  promo_rate_days: "45",
  signup_bonus_days: "45",
  annual_fee_days: "45",
  tax_installment_days: "21",
  rate_lock_days: "60",
  manual_premium_days: "21",
  notifications_enabled: true,
};

interface SettingsDraft {
  document_expiry_days: string;
  policy_renewal_days: string;
  warranty_days: string;
  warranty_miles: string;
  promo_rate_days: string;
  signup_bonus_days: string;
  annual_fee_days: string;
  tax_installment_days: string;
  rate_lock_days: string;
  manual_premium_days: string;
  notifications_enabled: boolean;
}

function settingsToDraft(s: AgendaSettingsDto): SettingsDraft {
  return {
    document_expiry_days: String(s.document_expiry_days),
    policy_renewal_days: String(s.policy_renewal_days),
    warranty_days: String(s.warranty_days),
    warranty_miles: String(s.warranty_miles),
    promo_rate_days: String(s.promo_rate_days),
    signup_bonus_days: String(s.signup_bonus_days),
    annual_fee_days: String(s.annual_fee_days),
    tax_installment_days: String(s.tax_installment_days),
    rate_lock_days: String(s.rate_lock_days),
    manual_premium_days: String(s.manual_premium_days),
    notifications_enabled: s.notifications_enabled,
  };
}

function parseNonNegativeInt(raw: string): number | null {
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) {
    return null;
  }
  const value = Number(trimmed);
  if (!Number.isSafeInteger(value) || value < 0) {
    return null;
  }
  return value;
}

type AgendaSortCol = "status" | "category" | "title" | "owner" | "due" | "days" | "amount";

/** Exportable columns in `buildAgendaTsv` order. */
const AGENDA_TSV_COLUMN_IDS = [
  "title",
  "status",
  "category",
  "owner",
  "due",
  "days",
  "amount",
] as const satisfies readonly AgendaSortCol[];

export type ReminderHorizonFilter = "all" | "overdue" | "7d" | "30d";

export function matchesReminderHorizon(
  item: AgendaItemDto,
  horizon: ReminderHorizonFilter,
): boolean {
  if (horizon === "all") {
    return true;
  }
  const isOverdue = item.overdue === true || (item.days_remaining != null && item.days_remaining < 0);
  if (horizon === "overdue") {
    return isOverdue;
  }
  if (isOverdue || item.days_remaining == null || item.days_remaining < 0) {
    return false;
  }
  if (horizon === "7d") {
    return item.days_remaining <= 7;
  }
  return item.days_remaining <= 30;
}

const REMINDER_HORIZON_OPTIONS: readonly {
  readonly id: ReminderHorizonFilter;
  readonly labelKey: StaticMessageId;
  readonly testId: string;
}[] = [
  { id: "all", labelKey: "ag-horizon-all", testId: "ag-horizon-all" },
  { id: "overdue", labelKey: "ag-horizon-overdue", testId: "ag-horizon-overdue" },
  { id: "7d", labelKey: "ag-horizon-7d", testId: "ag-horizon-7d" },
  { id: "30d", labelKey: "ag-horizon-30d", testId: "ag-horizon-30d" },
];

export interface AgendaScreenProps {
  client: CaiShenClient;
  view: AgendaViewDto;
  people: PersonDto[];
  signupBonuses?: readonly SignupBonusViewDto[];
  lastNotificationSync: NotificationSyncDto | null;
  onNotificationSynced: (sync: NotificationSyncDto) => void;
  viewMode?: ViewMode;
  onChangeViewMode?: (next: ViewMode) => void;
  maskAmounts?: boolean;
  lockEpoch?: number;
  reportingCurrency: string;
  reportingScale: number;
  onNavigateToScreen?: (screen: ActiveScreen) => void;
  onNavigate?: (screen: ActiveScreen) => void;
  onAddPerson?: () => void;
  onDataUpdated: () => Promise<void>;
  onLockedError: () => void;
}

function accountKindToScreen(kind: string): ActiveScreen {
  if (kind === "credit_card" || kind === "debit_card") {
    return "credit-cards";
  }
  if (kind === "checking" || kind === "savings" || kind === "cash" || kind === "gift_card") {
    return "bank-accounts";
  }
  if (
    kind === "brokerage" ||
    kind === "crypto_exchange" ||
    kind === "crypto_wallet" ||
    kind === "receivable" ||
    kind === "expected_inflow" ||
    kind === "other_asset"
  ) {
    return "investments";
  }
  if (kind === "retirement") {
    return "retirement";
  }
  if (kind === "education") {
    return "education";
  }
  if (kind === "loan") {
    return "assets-property";
  }
  return "credit-cards";
}

export function targetScreenForReminder(
  item: AgendaItemDto,
  signupBonuses: readonly SignupBonusViewDto[] = [],
): ActiveScreen | null {
  if (item.source_table === "signup_bonus") {
    const bonus = signupBonuses.find((b) => b.id === item.source_id);
    return bonus ? accountKindToScreen(bonus.account_kind) : "credit-cards";
  }
  if (item.source_table === "signup_bonus_requirement") {
    const bonus = signupBonuses.find((b) => b.requirements.some((r) => r.id === item.source_id));
    return bonus ? accountKindToScreen(bonus.account_kind) : "credit-cards";
  }
  switch (item.source_table) {
    case "account":
    case "card_extras":
      return "credit-cards";
    case "cash_account":
    case "cash_account_extras":
      return "bank-accounts";
    case "policy":
      return "insurance";
    case "vehicle_warranty":
    case "vehicle":
    case "property":
    case "loan":
      return "assets-property";
    case "tax_installment":
    case "tax_year":
      return "tax";
    case "service":
    case "budget_line":
      return "budget";
    case "contribution_limit":
      return "contributions";
    case "identity_document":
      return "identity";
    case "loyalty_program":
      return "loyalty";
    case "benefits_record":
      return "benefits";
    case "education_profile":
    case "education_course":
      return "education";
    default:
      break;
  }
  switch (item.kind) {
    case "document_expiration":
      return "identity";
    case "policy_renewal":
    case "manual_premium_due":
      return "insurance";
    case "warranty_date":
    case "warranty_mileage":
      return "assets-property";
    case "promo_rate_end":
    case "signup_bonus_deadline":
    case "annual_fee_due":
      return "credit-cards";
    case "tax_installment_due":
      return "tax";
    case "rate_lock_end":
      return "budget";
    case "contribution_room_90":
    case "contribution_room_100":
      return "contributions";
    default:
      return null;
  }
}

function isInteractiveRowTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) {
    return false;
  }
  return Boolean(target.closest("button, a, input, select, textarea"));
}

const REMINDERS_INFO_MARGIN = 8;
const REMINDERS_INFO_GAP = 6;

function remindersInfoPanelWidth(viewportWidth: number): number {
  const room = viewportWidth - REMINDERS_INFO_MARGIN * 2;
  if (room >= 160) {
    return Math.min(352, Math.max(160, room));
  }
  return Math.min(352, Math.max(0, room));
}

function isFiniteButtonRect(rect: DOMRect): boolean {
  return (
    Number.isFinite(rect.left) &&
    Number.isFinite(rect.top) &&
    Number.isFinite(rect.bottom) &&
    Number.isFinite(rect.width) &&
    Number.isFinite(rect.height)
  );
}

function computeRemindersInfoPanelStyle(
  btnRect: DOMRect,
  panelHeight: number,
  viewportWidth: number,
  viewportHeight: number,
): CSSProperties | undefined {
  if (!(viewportWidth > 0 && viewportHeight > 0) || !isFiniteButtonRect(btnRect)) {
    return undefined;
  }
  const margin = REMINDERS_INFO_MARGIN;
  const panelWidth = remindersInfoPanelWidth(viewportWidth);
  const left = Math.max(
    margin,
    Math.min(btnRect.left, Math.max(margin, viewportWidth - panelWidth - margin)),
  );
  const height = Number.isFinite(panelHeight) && panelHeight > 0 ? panelHeight : 0;
  let top = btnRect.bottom + REMINDERS_INFO_GAP;
  if (
    height > 0 &&
    top + height > viewportHeight - margin &&
    btnRect.top - REMINDERS_INFO_GAP - height >= margin
  ) {
    top = btnRect.top - REMINDERS_INFO_GAP - height;
  } else {
    top = Math.max(
      margin,
      Math.min(top, Math.max(margin, viewportHeight - height - margin)),
    );
  }
  return {
    position: "fixed",
    top: `${Math.round(top)}px`,
    left: `${Math.round(left)}px`,
    width: `${Math.round(panelWidth)}px`,
    right: "auto",
  };
}

function sameInfoPanelStyle(
  current: CSSProperties | undefined,
  next: CSSProperties | undefined,
): boolean {
  if (current === next) {
    return true;
  }
  if (!current || !next) {
    return false;
  }
  return (
    current.position === next.position &&
    current.top === next.top &&
    current.left === next.left &&
    current.width === next.width &&
    current.right === next.right
  );
}

export const AgendaScreen = withScreenChrome(function AgendaScreen({
  client,
  view,
  people,
  signupBonuses = [],
  lastNotificationSync,
  onNotificationSynced,
  viewMode = "boxes",
  onChangeViewMode,
  maskAmounts = false,
  lockEpoch,
  reportingCurrency,
  reportingScale,
  onNavigateToScreen,
  onNavigate,
  onAddPerson,
  onDataUpdated,
  onLockedError,
}: AgendaScreenProps) {
  const navigateToScreen = onNavigateToScreen ?? onNavigate;
  const { locale, t, formatDate, formatMoney } = useI18n();
  const readOnly = useLedgerReadOnly();
  const { pushToast, getToastEpoch } = useToast();
  const mountedRef = useRef(true);
  const lockEpochRef = useRef(lockEpoch);
  lockEpochRef.current = lockEpoch;
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  const { openContextMenu, openMenuAtElement } = useContextMenu();
  const activePeople = useMemo(() => people.filter((p) => !p.archived), [people]);
  const peopleById = useMemo(() => new Map(people.map((p) => [p.id, p])), [people]);

  const [tab, setTab] = useState<"list" | "settings">("list");
  const globalPersonFilter = useGlobalPersonFilter();
  const [localPersonId, setLocalPersonId] = useState<number | null>(null);
  const filterPersonId = globalPersonFilter ? globalPersonFilter.selectedPersonId : localPersonId;
  const setFilterPersonId = globalPersonFilter?.setSelectedPersonId ?? setLocalPersonId;
  const [filterKind, setFilterKind] = useState<string>("all");
  const [categoryFilter, setCategoryFilter] = useState<AgendaCategoryFilter>("all");
  const [horizon, setHorizon] = useState<ReminderHorizonFilter>("all");
  const [sheetQuery, setSheetQuery] = useState("");
  const { sortCol, sortDir, toggleSort } = useSheetSort<AgendaSortCol>("due", "asc");
  const collator = useMemo(() => getCachedCollator(locale), [locale]);
  const dash = t("balance-unknown-dash");
  const columns = useMemo<readonly TableColumnDef[]>(
    () => [
      { id: "title", label: t("sheet-col-title"), locked: true },
      { id: "status", label: t("sheet-col-status") },
      { id: "category", label: t("sheet-col-category") },
      { id: "owner", label: t("sheet-col-owner") },
      { id: "due", label: t("sheet-col-date") },
      { id: "days", label: t("sheet-col-timing") },
      { id: "amount", label: t("sheet-col-amount") },
      { id: "actions", label: t("sheet-col-actions"), locked: true },
    ],
    [t],
  );
  const cols = useTableColumns("agenda", columns, lockEpoch);
  const boxesColumns = useMemo<readonly TableColumnDef[]>(
    () => [
      { id: "status", label: t("sheet-col-status") },
      { id: "title", label: t("sheet-col-title"), locked: true },
      { id: "owner", label: t("sheet-col-owner") },
      { id: "timing", label: t("sheet-col-timing") },
      ...(navigateToScreen
        ? [{ id: "actions", label: t("sheet-col-actions"), locked: true }]
        : []),
    ],
    [navigateToScreen, t],
  );
  const boxesCols = useTableColumns("agenda-boxes", boxesColumns, lockEpoch);
  const [banner, setBanner] = useState<{
    kind: "success" | "warning" | "error";
    text: string;
  } | null>(null);
  const [syncBusy, setSyncBusy] = useState(false);
  const [settingsBusy, setSettingsBusy] = useState(false);
  const [draft, setDraft] = useState<SettingsDraft>(() => settingsToDraft(view.settings));
  const prevSettingsRef = useRef(view.settings);
  const [infoOpen, setInfoOpen] = useState(false);
  const infoRef = useRef<HTMLDivElement>(null);
  const infoButtonRef = useRef<HTMLButtonElement>(null);
  const infoPanelRef = useRef<HTMLDivElement>(null);
  const [infoPanelStyle, setInfoPanelStyle] = useState<CSSProperties | undefined>(undefined);
  const [prevLockEpoch, setPrevLockEpoch] = useState(lockEpoch);

  if (prevLockEpoch !== lockEpoch) {
    setPrevLockEpoch(lockEpoch);
    setLocalPersonId(null);
    setFilterKind("all");
    setCategoryFilter("all");
    setHorizon("all");
    setSheetQuery("");
    setInfoOpen(false);
    setInfoPanelStyle(undefined);
    setBanner(null);
  }

  useEffect(() => {
    if (prevSettingsRef.current === view.settings) {
      return;
    }
    prevSettingsRef.current = view.settings;
    setDraft(settingsToDraft(view.settings));
  }, [view.settings]);

  useEffect(() => {
    if (!infoOpen) return;
    const onOutsideClick = (e: PointerEvent) => {
      if (e.target instanceof Node && !infoRef.current?.contains(e.target)) setInfoOpen(false);
    };
    const onEscape = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      e.preventDefault();
      setInfoOpen(false);
      infoButtonRef.current?.focus();
    };
    document.addEventListener("pointerdown", onOutsideClick);
    document.addEventListener("keydown", onEscape);
    return () => {
      document.removeEventListener("pointerdown", onOutsideClick);
      document.removeEventListener("keydown", onEscape);
    };
  }, [infoOpen]);

  useLayoutEffect(() => {
    if (!infoOpen) {
      setInfoPanelStyle(undefined);
      return;
    }

    const placePanel = () => {
      const button = infoButtonRef.current;
      if (!button) {
        setInfoPanelStyle(undefined);
        return;
      }
      const next = computeRemindersInfoPanelStyle(
        button.getBoundingClientRect(),
        infoPanelRef.current?.getBoundingClientRect().height ?? 0,
        window.innerWidth,
        window.innerHeight,
      );
      setInfoPanelStyle((prev) => (sameInfoPanelStyle(prev, next) ? prev : next));
    };

    placePanel();
    window.addEventListener("resize", placePanel);
    window.addEventListener("scroll", placePanel, true);
    return () => {
      window.removeEventListener("resize", placePanel);
      window.removeEventListener("scroll", placePanel, true);
    };
  }, [infoOpen]);

  const { handleError } = useScreenActions({
    client,
    onLockedError,
    onBanner: setBanner,
    onConflict: onDataUpdated,
  });

  const localizeKind = useCallback(
    (kind: string): string => {
      const found = AGENDA_KINDS.find((k) => k.kind === kind);
      return found ? t(found.labelKey) : kind;
    },
    [t],
  );

  const personCounts = useMemo(
    () => computeAgendaPersonCounts(view.items),
    [view.items],
  );

  const personAndKindItems = useMemo(() => {
    return view.items.filter((item) => {
      if (filterPersonId !== null) {
        const matchesPerson =
          item.person_id === filterPersonId || item.owner_ids.includes(filterPersonId);
        if (!matchesPerson) {
          return false;
        }
      }
      if (filterKind !== "all" && item.kind !== filterKind) {
        return false;
      }
      return true;
    });
  }, [view.items, filterPersonId, filterKind]);

  const categoryCounts = useMemo(
    () => computeAgendaCategoryCounts(personAndKindItems),
    [personAndKindItems],
  );

  const visibleCategoryGroups = useMemo(
    () => getVisibleAgendaCategoryGroups(categoryCounts, categoryFilter),
    [categoryCounts, categoryFilter],
  );

  const visibleItems = useMemo(
    () => filterAgendaItemsByCategory(personAndKindItems, categoryFilter),
    [personAndKindItems, categoryFilter],
  );

  const hasActiveFilters =
    categoryFilter !== "all" ||
    filterPersonId !== null ||
    filterKind !== "all" ||
    horizon !== "all" ||
    sheetQuery.trim().length > 0;

  const handleClearFilters = useCallback(() => {
    setFilterPersonId(null);
    setFilterKind("all");
    setCategoryFilter("all");
    setHorizon("all");
    setSheetQuery("");
  }, [setFilterPersonId]);

  const horizonCounts = useMemo(() => {
    let overdue = 0;
    let due7 = 0;
    let due30 = 0;
    for (const item of visibleItems) {
      if (matchesReminderHorizon(item, "overdue")) {
        overdue += 1;
      } else {
        if (matchesReminderHorizon(item, "7d")) {
          due7 += 1;
        }
        if (matchesReminderHorizon(item, "30d")) {
          due30 += 1;
        }
      }
    }
    return {
      all: visibleItems.length,
      overdue,
      "7d": due7,
      "30d": due30,
    };
  }, [visibleItems]);

  const overdueCount = horizonCounts.overdue;

  const horizonItems = useMemo(
    () =>
      horizon === "all"
        ? visibleItems
        : visibleItems.filter((item) => matchesReminderHorizon(item, horizon)),
    [visibleItems, horizon],
  );

  const urgencyGroups = useMemo(
    () => groupAgendaItemsByUrgency(horizonItems),
    [horizonItems],
  );

  const urgencyMetaByKey = useMemo(
    () => new Map(AGENDA_URGENCY_GROUPS.map((meta) => [meta.key, meta])),
    [],
  );

  const handleSyncNotifications = async () => {
    setSyncBusy(true);
    setBanner(null);
    try {
      const result = await client.syncAgendaNotifications(
        null,
        buildAgendaNotificationLabels(t),
      );
      onNotificationSynced(result);
      if (!result.notifications_enabled) {
        setBanner({
          kind: "warning",
          text: t("ag-notif-sync-disabled", { evaluated: result.evaluated_count }),
        });
      } else if (result.dispatched_count > 0) {
        setBanner({
          kind: "success",
          text: t("ag-notif-sync-result", {
            dispatched: result.dispatched_count,
            evaluated: result.evaluated_count,
          }),
        });
      } else {
        setBanner({
          kind: "success",
          text: t("ag-notif-sync-up-to-date", { evaluated: result.evaluated_count }),
        });
      }
    } catch (err) {
      handleError(err);
    } finally {
      setSyncBusy(false);
    }
  };

  const handleSaveSettings = async (e: FormEvent) => {
    e.preventDefault();
    const documentExpiryDays = parseNonNegativeInt(draft.document_expiry_days);
    const policyRenewalDays = parseNonNegativeInt(draft.policy_renewal_days);
    const warrantyDays = parseNonNegativeInt(draft.warranty_days);
    const warrantyMiles = parseNonNegativeInt(draft.warranty_miles);
    const promoRateDays = parseNonNegativeInt(draft.promo_rate_days);
    const signupBonusDays = parseNonNegativeInt(draft.signup_bonus_days);
    const annualFeeDays = parseNonNegativeInt(draft.annual_fee_days);
    const taxInstallmentDays = parseNonNegativeInt(draft.tax_installment_days);
    const rateLockDays = parseNonNegativeInt(draft.rate_lock_days);
    const manualPremiumDays = parseNonNegativeInt(draft.manual_premium_days);

    if (
      documentExpiryDays === null ||
      policyRenewalDays === null ||
      warrantyDays === null ||
      warrantyMiles === null ||
      promoRateDays === null ||
      signupBonusDays === null ||
      annualFeeDays === null ||
      taxInstallmentDays === null ||
      rateLockDays === null ||
      manualPremiumDays === null
    ) {
      setBanner({ kind: "error", text: t("ag-settings-invalid-number") });
      return;
    }

    const startEpoch = lockEpochRef.current;
    const startToastEpoch = getToastEpoch();
    setSettingsBusy(true);
    setBanner(null);
    try {
      await client.updateAgendaSettings({
        expected_version: view.settings.version,
        document_expiry_days: documentExpiryDays,
        policy_renewal_days: policyRenewalDays,
        warranty_days: warrantyDays,
        warranty_miles: warrantyMiles,
        promo_rate_days: promoRateDays,
        signup_bonus_days: signupBonusDays,
        annual_fee_days: annualFeeDays,
        tax_installment_days: taxInstallmentDays,
        rate_lock_days: rateLockDays,
        manual_premium_days: manualPremiumDays,
        notifications_enabled: draft.notifications_enabled,
      });
      if (!mountedRef.current || lockEpochRef.current !== startEpoch) {
        return;
      }
      await onDataUpdated();
      if (!mountedRef.current || lockEpochRef.current !== startEpoch) {
        return;
      }
      pushToast({ kind: "success", text: t("ag-settings-saved"), expectedEpoch: startToastEpoch });
    } catch (err) {
      if (mountedRef.current && lockEpochRef.current === startEpoch) {
        handleError(err);
      }
    } finally {
      if (mountedRef.current && lockEpochRef.current === startEpoch) {
        setSettingsBusy(false);
      }
    }
  };

  const renderOwnerAccent = (item: AgendaItemDto): string => {
    if (item.owner_ids.length > 1) {
      return "var(--color-joint-accent)";
    }
    const pid = item.person_id ?? item.owner_ids[0];
    if (pid != null) {
      return peopleById.get(pid)?.color ?? "var(--color-joint-accent)";
    }
    return "var(--separator-strong)";
  };

  const renderOwnerCell = (item: AgendaItemDto) => {
    if (item.owner_ids.length > 1) {
      const names = item.owner_ids
        .map((id) => peopleById.get(id)?.preferred_name)
        .filter((n): n is string => Boolean(n));
      return (
        <span className="inline-meta">
          <span className="badge badge--joint">{t("badge-joint")}</span>
          <span>{names.join(", ") || item.person_name || t("ag-owner-household")}</span>
        </span>
      );
    }
    const pid = item.person_id ?? item.owner_ids[0];
    if (pid != null) {
      const person = peopleById.get(pid);
      const label = item.person_name || person?.preferred_name || t("ag-owner-household");
      return (
        <span className="inline-meta">
          <span
            className="owner-dot"
            style={{ backgroundColor: person?.color ?? "var(--color-joint-accent)" }}
            aria-hidden="true"
          />
          <span>{label}</span>
        </span>
      );
    }
    return <span>{t("ag-owner-household")}</span>;
  };

  const renderTimingAndAmount = (
    item: AgendaItemDto,
  ): Array<{ text: string; isAmount?: boolean }> => {
    const parts: Array<{ text: string; isAmount?: boolean }> = [];

    if (item.due_on) {
      parts.push({ text: t("ag-due-date", { date: formatDate(item.due_on) }) });
    }
    if (item.days_remaining != null) {
      if (item.days_remaining < 0) {
        parts.push({ text: t("ag-days-overdue", { days: Math.abs(item.days_remaining) }) });
      } else if (item.days_remaining === 0) {
        parts.push({ text: t("ag-days-today") });
      } else {
        parts.push({ text: t("ag-days-remaining", { days: item.days_remaining }) });
      }
    }
    if (item.kind === "warranty_mileage" && item.remaining_miles != null) {
      if (item.remaining_miles <= 0) {
        parts.push({
          text: t("ag-miles-exceeded", { miles: formatInteger(locale, item.remaining_miles) }),
        });
      } else {
        parts.push({
          text: t("ag-miles-remaining", { miles: formatInteger(locale, item.remaining_miles) }),
        });
      }
      if (item.current_odometer_miles != null && item.mileage_cap != null) {
        parts.push({
          text: t("ag-miles-detail", {
            odometer: formatInteger(locale, item.current_odometer_miles),
            cap: formatInteger(locale, item.mileage_cap),
          }),
        });
      }
    }
    if (item.percent_used_bps != null) {
      parts.push({
        text: t("ag-percent-used", { percent: bpsToEditablePercent(item.percent_used_bps) }),
        isAmount: true,
      });
    }
    if (item.amount_minor != null) {
      const currency = item.currency || reportingCurrency;
      const scale =
        currency === reportingCurrency ? reportingScale : defaultCurrencyScale(currency);
      const formattedAmount = formatMoney(item.amount_minor, currency, scale);
      if (item.kind === "contribution_room_90" || item.kind === "contribution_room_100") {
        parts.push({
          text: t("ag-amount-remaining-room", { amount: formattedAmount }),
          isAmount: true,
        });
      } else if (item.kind === "signup_bonus_deadline") {
        parts.push({
          text: t("ag-amount-spend-required", { amount: formattedAmount }),
          isAmount: true,
        });
      } else {
        parts.push({
          text: t("ag-amount-due", { amount: formattedAmount }),
          isAmount: true,
        });
      }
    }

    return parts;
  };

  const buildItemMenuEntries = useCallback(
    (item: AgendaItemDto): ContextMenuEntry[] => {
      const targetScreen = targetScreenForReminder(item, signupBonuses);
      const entries: ContextMenuEntry[] = [];
      if (targetScreen && navigateToScreen) {
        const screenLabel = t(SCREEN_NAV_LABEL_KEY[targetScreen]);
        entries.push({
          id: "open-linked-screen",
          label: t("ag-open-in-screen", { screen: screenLabel }),
          onSelect: () => navigateToScreen(targetScreen),
        });
      }
      const copyValue = [
        item.title,
        item.subtitle ?? "",
        item.due_on ? formatDate(item.due_on) : "",
      ]
        .filter(Boolean)
        .join(" - ");
      entries.push({
        id: "copy",
        label: t("ctx-copy"),
        onSelect: () => {
          void copyPlainText(copyValue);
        },
      });
      return entries;
    },
    [formatDate, navigateToScreen, signupBonuses, t],
  );

  const handleItemContextMenu = useCallback(
    (e: ReactMouseEvent, item: AgendaItemDto) => {
      openContextMenu(e, buildItemMenuEntries(item));
    },
    [buildItemMenuEntries, openContextMenu],
  );

  const sheetItems = useMemo(() => {
    const q = sheetQuery.trim().toLowerCase();
    const filtered = horizonItems.filter((item) => {
      if (!q) return true;
      const hay = [
        item.title,
        item.subtitle ?? "",
        item.person_name ?? "",
        localizeKind(item.kind),
        item.due_on ?? "",
      ]
        .join(" ")
        .toLowerCase();
      return hay.includes(q);
    });
    const dir = sortDir === "asc" ? 1 : -1;
    filtered.sort((a, b) => {
      let cmp = 0;
      switch (sortCol) {
        case "status":
          cmp = Number(b.overdue) - Number(a.overdue);
          break;
        case "category":
          cmp = compareStrings(localizeKind(a.kind), localizeKind(b.kind), collator);
          break;
        case "title":
          cmp = compareStrings(a.title, b.title, collator);
          break;
        case "owner":
          cmp = compareStrings(a.person_name, b.person_name, collator);
          break;
        case "due":
          cmp = compareStrings(a.due_on, b.due_on, collator);
          break;
        case "days":
          cmp = compareNullableNumbers(a.days_remaining, b.days_remaining);
          break;
        case "amount":
          cmp = compareMinorUnits(a.amount_minor, b.amount_minor);
          break;
      }
      if (cmp === 0) {
        cmp = compareStrings(a.title, b.title, collator);
      }
      return cmp * dir;
    });
    return filtered;
  }, [collator, horizonItems, sheetQuery, sortCol, sortDir]);

  const buildAgendaTsv = useCallback(
    () => {
      const keep = AGENDA_TSV_COLUMN_IDS.map((colId) => cols.isVisible(colId));
      return {
        headers: [
          t("sheet-col-title"),
          t("sheet-col-status"),
          t("sheet-col-category"),
          t("sheet-col-owner"),
          t("sheet-col-date"),
          t("sheet-col-timing"),
          t("sheet-col-amount"),
        ].filter((_, index) => keep[index]),
        rows: sheetItems.map((item) => {
          const ownerText =
            item.owner_ids.length > 1
              ? item.owner_ids
                  .map((id) => peopleById.get(id)?.preferred_name)
                  .filter((n): n is string => Boolean(n))
                  .join(", ") ||
                item.person_name ||
                t("ag-owner-household")
              : (() => {
                  const pid = item.person_id ?? item.owner_ids[0];
                  if (pid != null) {
                    return (
                      item.person_name ||
                      peopleById.get(pid)?.preferred_name ||
                      t("ag-owner-household")
                    );
                  }
                  return t("ag-owner-household");
                })();

          const timingParts: string[] = [];
          if (item.days_remaining != null) {
            if (item.days_remaining < 0) {
              timingParts.push(t("ag-days-overdue", { days: Math.abs(item.days_remaining) }));
            } else if (item.days_remaining === 0) {
              timingParts.push(t("ag-days-today"));
            } else {
              timingParts.push(t("ag-days-remaining", { days: item.days_remaining }));
            }
          }
          if (item.kind === "warranty_mileage" && item.remaining_miles != null) {
            timingParts.push(
              item.remaining_miles <= 0
                ? t("ag-miles-exceeded", { miles: formatInteger(locale, item.remaining_miles) })
                : t("ag-miles-remaining", { miles: formatInteger(locale, item.remaining_miles) }),
            );
          }
          if (item.percent_used_bps != null) {
            timingParts.push(
              t("ag-percent-used", { percent: bpsToEditablePercent(item.percent_used_bps) }),
            );
          }

          const currency = item.currency || reportingCurrency;
          const scale =
            currency === reportingCurrency ? reportingScale : defaultCurrencyScale(currency);
          const amountText =
            item.amount_minor != null ? formatMoney(item.amount_minor, currency, scale) : dash;

          return [
            item.subtitle ? `${item.title} - ${item.subtitle}` : item.title,
            item.overdue ? t("ag-status-overdue") : t("ag-status-upcoming"),
            localizeKind(item.kind),
            ownerText,
            item.due_on ? formatDate(item.due_on) : dash,
            timingParts.join(" · ") || dash,
            amountText,
          ].filter((_, index) => keep[index]);
        }),
      };
    },
    [
      cols.isVisible,
      dash,
      formatDate,
      formatMoney,
      locale,
      localizeKind,
      peopleById,
      reportingCurrency,
      reportingScale,
      sheetItems,
      t,
    ],
  );

  const selectedPersonName = filterPersonId === null ? undefined : peopleById.get(filterPersonId)?.preferred_name;
  const selectedCategoryLabel = visibleCategoryGroups.find((group) => group.id === categoryFilter)?.labelKey;

  useReportGlobalPersonCounts(tab === "list" ? view.items.length : undefined, tab === "list" ? personCounts : undefined);

  return (
    <section className="screen-shell" data-testid="agenda-screen">
      <ScreenHeader
        collapsible
        compactSummary={
          <>
            {view.as_of && <span className="tag-badge">{t("ag-as-of", { date: formatDate(view.as_of) })}</span>}
            <span className="tag-badge">{t("ag-summary-total", { count: visibleItems.length })}</span>
            {overdueCount > 0 && (
              <span className="badge badge--stale">{t("ag-summary-overdue", { count: overdueCount })}</span>
            )}
            {selectedPersonName && <span className="tag-badge">{selectedPersonName}</span>}
            {selectedCategoryLabel && <span className="tag-badge">{t(selectedCategoryLabel)}</span>}
            {filterKind !== "all" && <span className="tag-badge">{localizeKind(filterKind)}</span>}
          </>
        }
        title={t("ag-title")}
        subtitle={t("ag-subtitle")}
        titleAction={
          <div ref={infoRef} className="reminders-info">
            <button
              ref={infoButtonRef}
              type="button"
              className="btn-sm btn-subtle"
              aria-label={t("ag-info-label")}
              aria-expanded={infoOpen}
              aria-controls={infoOpen ? "reminders-info-panel" : undefined}
              onClick={() => setInfoOpen(!infoOpen)}
            >
              ?
            </button>
            {infoOpen && (
              <div
                ref={infoPanelRef}
                id="reminders-info-panel"
                className="reminders-info-panel"
                data-testid="ag-exclusion-note"
                style={infoPanelStyle}
              >
                {t("ag-exclusion-note")}
              </div>
            )}
          </div>
        }
        actions={
          <div className="row-wrap">
            <TabBar
              ariaLabel={t("ag-title")}
              activeTab={tab}
              tabs={[
                { id: "list" as const, label: t("ag-tab-list"), count: visibleItems.length },
                { id: "settings" as const, label: t("ag-tab-settings") },
              ]}
              onSelect={setTab}
            />
            {tab === "list" && onChangeViewMode && (
              <ViewModeToggle
                mode={viewMode}
                onChange={onChangeViewMode}
                testId="agenda-view-mode"
              />
            )}
          </div>
        }
      />

      <CollapsibleHeaderSection>
        {/* Summary & OS Notification Mirror Bar */}
        <div className="panel toolbar-row" data-testid="ag-summary-bar">
          <div className="inline-meta">
            {view.as_of && (
              <span className="badge badge--fresh" data-testid="ag-as-of">
                {t("ag-as-of", { date: formatDate(view.as_of) })}
              </span>
            )}
            <span className="badge" data-testid="ag-summary-total">
              {t("ag-summary-total", { count: visibleItems.length })}
            </span>
            {overdueCount > 0 && (
              <span className="badge badge--stale" data-testid="ag-summary-overdue">
                <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
                  <path d="M6 1L11 10H1L6 1Z" fill="currentColor" />
                </svg>
                <span>{t("ag-summary-overdue", { count: overdueCount })}</span>
              </span>
            )}
            <span
              className={`badge ${view.settings.notifications_enabled ? "badge--fresh" : "badge--unknown"}`}
              data-testid="ag-notif-status"
            >
              {view.settings.notifications_enabled
                ? t("ag-notif-status-on")
                : t("ag-notif-status-off")}
            </span>
          </div>

          <div className="inline-meta">
            {lastNotificationSync && (
              <span className="muted-text" data-testid="ag-notif-sync-summary">
                {!lastNotificationSync.notifications_enabled
                  ? t("ag-notif-sync-disabled", {
                      evaluated: lastNotificationSync.evaluated_count,
                    })
                  : lastNotificationSync.dispatched_count > 0
                    ? t("ag-notif-sync-result", {
                        dispatched: lastNotificationSync.dispatched_count,
                        evaluated: lastNotificationSync.evaluated_count,
                      })
                    : t("ag-notif-sync-up-to-date", {
                        evaluated: lastNotificationSync.evaluated_count,
                      })}
              </span>
            )}
            <button
              type="button"
              className="btn-sm"
              disabled={syncBusy}
              data-testid="ag-sync-notifications-btn"
              onClick={() => void handleSyncNotifications()}
            >
              {t("ag-notif-sync-action")}
            </button>
          </div>
        </div>
      </CollapsibleHeaderSection>

      <StatusBanner banner={banner} onDismiss={() => setBanner(null)} testId="ag-banner" />

      {tab === "list" ? (
        <>
          <CollapsibleHeaderSection>
            {/* Filters: Person chips + Category selector */}
            <div className="toolbar-row">
              {!globalPersonFilter?.hideLocalPersonFilter && (
                <PersonFilterBar
                  people={activePeople}
                  selectedPersonId={filterPersonId}
                  allLabel={t("ag-filter-person-all")}
                  ariaLabel={t("ag-filter-person-all")}
                  toggleOffOnReselect={true}
                  testId="ag-person-chips"
                  totalCount={view.items.length}
                  countsByPersonId={personCounts}
                  onSelectPerson={setFilterPersonId}
                />
              )}

              <label className="inline-meta">
                <span>{t("ag-filter-kind-label")}</span>
                <select
                  aria-label={t("ag-filter-kind-label")}
                  data-testid="ag-kind-filter"
                  value={filterKind}
                  onChange={(e) => setFilterKind(e.target.value)}
                >
                  <option value="all">{t("ag-filter-kind-all")}</option>
                  {AGENDA_KINDS.map((k) => (
                    <option key={k.kind} value={k.kind}>
                      {t(k.labelKey)}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            {/* Category Filter Chips (both Boxes & Spreadsheet modes) */}
            {(personAndKindItems.length > 0 || categoryFilter !== "all") && (
              <div className="budget-bills-filter-bar" data-testid="ag-category-filter-bar">
                <div className="budget-bills-filter-controls">
                  <div
                    className="budget-filter-group"
                    role="group"
                    aria-label={t("ag-cat-filter-aria")}
                    data-testid="ag-category-filter"
                  >
                    <button
                      type="button"
                      className={
                        categoryFilter === "all"
                          ? "sub-filter-pill sub-filter-pill--active"
                          : "sub-filter-pill"
                      }
                      aria-pressed={categoryFilter === "all"}
                      data-testid="ag-cat-filter-all"
                      onClick={() => setCategoryFilter("all")}
                    >
                      <span>{t("ag-cat-all")}</span>
                      <span
                        className="sub-filter-count mono-num"
                        data-testid="ag-cat-filter-all-count"
                      >
                        {formatInteger(locale, categoryCounts.all)}
                      </span>
                    </button>
                    {visibleCategoryGroups.map((group) => {
                      const active = categoryFilter === group.id;
                      return (
                        <button
                          key={group.id}
                          type="button"
                          className={
                            active ? "sub-filter-pill sub-filter-pill--active" : "sub-filter-pill"
                          }
                          aria-pressed={active}
                          data-testid={`ag-cat-filter-${group.id}`}
                          onClick={() => setCategoryFilter(group.id)}
                        >
                          <span>{t(group.labelKey)}</span>
                          <span
                            className="sub-filter-count mono-num"
                            data-testid={`ag-cat-filter-${group.id}-count`}
                          >
                            {formatInteger(locale, group.count)}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {hasActiveFilters && (
                  <div className="budget-bills-filter-meta" data-testid="ag-filter-meta">
                    <span
                      className="budget-bills-count mono-num"
                      data-testid="ag-filter-showing-count"
                    >
                      {t("ag-filter-showing-count", {
                        shown: viewMode === "spreadsheet" ? sheetItems.length : horizonItems.length,
                        total: view.items.length,
                      })}
                    </span>
                    <button
                      type="button"
                      className="btn-sm"
                      data-testid="ag-clear-filters"
                      onClick={handleClearFilters}
                    >
                      {t("ag-filter-clear")}
                    </button>
                  </div>
                )}
              </div>
            )}

            {/* Urgent Summary + Horizon Filter Bar (both Boxes & Spreadsheet modes) */}
            {visibleItems.length > 0 && (
              <div className="ag-horizon-bar" data-testid="ag-horizon-bar">
                <div className="ag-urgent-summary" data-testid="ag-urgent-summary">
                  {horizonCounts.overdue > 0 && (
                    <span className="badge badge--stale" data-testid="ag-urgent-overdue">
                      {t("ag-urgent-overdue", { count: horizonCounts.overdue })}
                    </span>
                  )}
                  {horizonCounts["7d"] > 0 && (
                    <span className="badge badge--aging" data-testid="ag-urgent-7d">
                      {t("ag-urgent-7d", { count: horizonCounts["7d"] })}
                    </span>
                  )}
                  {horizonCounts.overdue === 0 && horizonCounts["7d"] === 0 && (
                    <span className="badge badge--fresh" data-testid="ag-urgent-none">
                      {t("ag-urgent-none")}
                    </span>
                  )}
                </div>

                <div
                  className="sub-filter-bar"
                  role="group"
                  aria-label={t("ag-horizon-filter-aria")}
                  data-testid="ag-horizon-filter"
                >
                  {REMINDER_HORIZON_OPTIONS.map((opt) => {
                    const active = horizon === opt.id;
                    const count = horizonCounts[opt.id];
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        className={
                          active
                            ? "sub-filter-pill ag-horizon-pill sub-filter-pill--active"
                            : "sub-filter-pill ag-horizon-pill"
                        }
                        aria-pressed={active}
                        data-testid={opt.testId}
                        onClick={() => setHorizon(opt.id)}
                      >
                        <span>{t(opt.labelKey)}</span>
                        <span className="sub-filter-count mono-num">
                          {formatInteger(locale, count)}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </CollapsibleHeaderSection>

          {/* Read-only Derived Reminders List */}
          <div className="panel" data-testid="ag-list">
            {view.items.length === 0 ? (
              activePeople.length === 0 && onAddPerson ? (
                <EmptyState
                  compact={true}
                  variant="default"
                  testId="ag-empty"
                  message={t("person-gate-why")}
                  actionLabel={readOnly ? undefined : t("nav-add-person")}
                  onAction={readOnly ? undefined : onAddPerson}
                  actionTestId="ag-empty-add-person-btn"
                />
              ) : (
                <EmptyState
                  compact={true}
                  variant="success"
                  testId="ag-empty"
                  message={t("ag-empty")}
                />
              )
            ) : visibleItems.length === 0 ? (
              <EmptyState
                compact={true}
                variant="filtered"
                testId="ag-filter-empty"
                message={t("ag-filter-empty")}
                actionLabel={t("ag-filter-clear")}
                onAction={handleClearFilters}
                actionTestId="ag-clear-filters-empty-btn"
              />
            ) : horizonItems.length === 0 ? (
              <EmptyState
                compact={true}
                variant="filtered"
                className="ag-horizon-empty"
                testId="ag-horizon-empty"
                message={t("ag-horizon-empty")}
                actionLabel={t("ag-horizon-reset")}
                onAction={() => setHorizon("all")}
                actionTestId="ag-horizon-reset-btn"
              />
            ) : viewMode === "spreadsheet" ? (
              <div className="spreadsheet-section" data-testid="agenda-spreadsheet">
                <SpreadsheetToolbar
                  query={sheetQuery}
                  onQueryChange={setSheetQuery}
                  rowCount={sheetItems.length}
                  totalCount={horizonItems.length}
                  onCopyTsv={buildAgendaTsv}
                  maskAmounts={maskAmounts}
                  testId="agenda-sheet-toolbar"
                >
                  {cols.button}
                </SpreadsheetToolbar>
                {cols.panel}
                <SpreadsheetScrollFrame>
                  <table className="spreadsheet-table" data-spreadsheet-table="agenda">
                    <thead>
                      <tr onContextMenu={cols.onHeaderContextMenu}>
                        {cols.visibleIds.map((colId) => {
                          switch (colId) {
                            case "title":
                              return (
                                <SortableHeader
                                  key={colId}
                                  column="title"
                                  label={t("sheet-col-title")}
                                  activeCol={sortCol}
                                  direction={sortDir}
                                  onSort={toggleSort}
                                  className="spreadsheet-col-sticky"
                                />
                              );
                            case "status":
                              return (
                                <SortableHeader
                                  key={colId}
                                  column="status"
                                  label={t("sheet-col-status")}
                                  activeCol={sortCol}
                                  direction={sortDir}
                                  onSort={toggleSort}
                                />
                              );
                            case "category":
                              return (
                                <SortableHeader
                                  key={colId}
                                  column="category"
                                  label={t("sheet-col-category")}
                                  activeCol={sortCol}
                                  direction={sortDir}
                                  onSort={toggleSort}
                                />
                              );
                            case "owner":
                              return (
                                <SortableHeader
                                  key={colId}
                                  column="owner"
                                  label={t("sheet-col-owner")}
                                  activeCol={sortCol}
                                  direction={sortDir}
                                  onSort={toggleSort}
                                />
                              );
                            case "due":
                              return (
                                <SortableHeader
                                  key={colId}
                                  column="due"
                                  label={t("sheet-col-date")}
                                  activeCol={sortCol}
                                  direction={sortDir}
                                  onSort={toggleSort}
                                />
                              );
                            case "days":
                              return (
                                <SortableHeader
                                  key={colId}
                                  column="days"
                                  label={t("sheet-col-timing")}
                                  activeCol={sortCol}
                                  direction={sortDir}
                                  onSort={toggleSort}
                                  numeric
                                />
                              );
                            case "amount":
                              return (
                                <SortableHeader
                                  key={colId}
                                  column="amount"
                                  label={t("sheet-col-amount")}
                                  activeCol={sortCol}
                                  direction={sortDir}
                                  onSort={toggleSort}
                                  numeric
                                />
                              );
                            case "actions":
                              return (
                                <th key={colId} scope="col" className="spreadsheet-th--actions">
                                  {t("sheet-col-actions")}
                                </th>
                              );
                            default:
                              return null;
                          }
                        })}
                      </tr>
                    </thead>
                    <tbody>
                      {sheetItems.length === 0 ? (
                        <tr>
                          <td
                            colSpan={cols.visibleCount}
                            className="spreadsheet-empty-cell"
                          >
                            {t("sheet-empty")}
                          </td>
                        </tr>
                      ) : (
                        sheetItems.map((item) => {
                          const targetScreen = targetScreenForReminder(item, signupBonuses);
                          const canNavigate = Boolean(targetScreen && navigateToScreen);
                          const screenLabel = targetScreen
                            ? t(SCREEN_NAV_LABEL_KEY[targetScreen])
                            : null;
                          const openLabel = screenLabel
                            ? t("ag-open-in-screen", { screen: screenLabel })
                            : null;
                          const openAria = screenLabel
                            ? t("ag-open-in-screen-aria", {
                                title: item.title,
                                screen: screenLabel,
                              })
                            : undefined;
                          const rowStyle = {
                            "--owner-accent": renderOwnerAccent(item),
                          } as CSSProperties;
                          const timingParts: string[] = [];
                          if (item.days_remaining != null) {
                            if (item.days_remaining < 0) {
                              timingParts.push(
                                t("ag-days-overdue", { days: Math.abs(item.days_remaining) }),
                              );
                            } else if (item.days_remaining === 0) {
                              timingParts.push(t("ag-days-today"));
                            } else {
                              timingParts.push(
                                t("ag-days-remaining", { days: item.days_remaining }),
                              );
                            }
                          }
                          if (item.kind === "warranty_mileage" && item.remaining_miles != null) {
                            timingParts.push(
                              item.remaining_miles <= 0
                                ? t("ag-miles-exceeded", {
                                    miles: formatInteger(locale, item.remaining_miles),
                                  })
                                : t("ag-miles-remaining", {
                                    miles: formatInteger(locale, item.remaining_miles),
                                  }),
                            );
                          }
                          const percentUsedText =
                            item.percent_used_bps != null
                              ? t("ag-percent-used", {
                                  percent: bpsToEditablePercent(item.percent_used_bps),
                                })
                              : null;
                          const currency = item.currency || reportingCurrency;
                          const scale =
                            currency === reportingCurrency
                              ? reportingScale
                              : defaultCurrencyScale(currency);

                          return (
                            <tr
                              key={item.item_key}
                              className={
                                canNavigate
                                  ? "spreadsheet-row row-owner-bar ag-row--navigable"
                                  : "spreadsheet-row row-owner-bar"
                              }
                              style={rowStyle}
                              data-testid={`ag-item-${item.item_key}`}
                              onContextMenu={(e) => handleItemContextMenu(e, item)}
                            >
                              {cols.visibleIds.map((colId) => {
                                switch (colId) {
                                  case "title":
                                    return (
                                      <td key={colId} className="spreadsheet-col-sticky spreadsheet-cell-name"
                                        onDoubleClick={targetScreen && navigateToScreen
                                          ? () => navigateToScreen(targetScreen) : undefined}
                                      >
                                        <strong>{item.title}</strong>
                                        {item.subtitle && (
                                          <span className="spreadsheet-sub-meta"> · {item.subtitle}</span>
                                        )}
                                      </td>
                                    );
                                  case "status":
                                    return (
                                      <td key={colId} className="spreadsheet-cell-nowrap">
                                        <span
                                          className={`badge ${item.overdue ? "badge--stale" : "badge--aging"}`}
                                          data-testid={`ag-status-${item.item_key}`}
                                        >
                                          {item.overdue ? t("ag-status-overdue") : t("ag-status-upcoming")}
                                        </span>
                                      </td>
                                    );
                                  case "category":
                                    return (
                                      <td key={colId} className="spreadsheet-cell-nowrap">
                                        <span className="badge" data-testid={`ag-kind-${item.item_key}`}>
                                          {localizeKind(item.kind)}
                                        </span>
                                      </td>
                                    );
                                  case "owner":
                                    return (
                                      <td key={colId} className="spreadsheet-cell-nowrap">{renderOwnerCell(item)}</td>
                                    );
                                  case "due":
                                    return (
                                      <td key={colId} className="spreadsheet-cell-nowrap mono-num">
                                        {item.due_on ? formatDate(item.due_on) : dash}
                                      </td>
                                    );
                                  case "days":
                                    return (
                                      <td key={colId} className="spreadsheet-td--num mono-num spreadsheet-cell-nowrap">
                                        {timingParts.length > 0 && <span>{timingParts.join(" · ")}</span>}
                                        {timingParts.length > 0 && percentUsedText && <span>{" · "}</span>}
                                        {percentUsedText && (
                                          <MaskedValue
                                            value={percentUsedText}
                                            masked={maskAmounts}
                                            dotsText={t("ag-percent-used", { percent: "••••" })}
                                          />
                                        )}
                                        {timingParts.length === 0 && !percentUsedText && dash}
                                      </td>
                                    );
                                  case "amount":
                                    return (
                                      <td key={colId} className="spreadsheet-td--num">
                                        {item.amount_minor != null ? (
                                          <MaskedMoneyValue
                                            valueMinor={item.amount_minor}
                                            currency={currency}
                                            scale={scale}
                                            maskAmounts={maskAmounts}
                                          />
                                        ) : (
                                          <span className="spreadsheet-muted">{dash}</span>
                                        )}
                                      </td>
                                    );
                                  case "actions":
                                    return (
                                      <td key={colId} className="spreadsheet-td--actions">
                                        <div className="spreadsheet-action-group">
                                          {navigateToScreen && targetScreen && (
                                            <button
                                              type="button"
                                              className="spreadsheet-action-btn ag-sheet-open-btn"
                                              data-sheet-row-edit="true"
                                              data-testid={`ag-open-${item.item_key}`}
                                              aria-label={openAria}
                                              title={openLabel ?? undefined}
                                              onClick={(e) => {
                                                e.stopPropagation();
                                                navigateToScreen(targetScreen);
                                              }}
                                            >
                                              <span>{t("ag-open-action")}</span>
                                              <span className="ag-row-nav-arrow" aria-hidden="true">
                                                →
                                              </span>
                                            </button>
                                          )}
                                          <button
                                            type="button"
                                            className="spreadsheet-action-btn spreadsheet-action-btn--icon"
                                            title={t("sheet-more-actions")}
                                            aria-label={`${item.title} ${t("sheet-more-actions")}`}
                                            aria-haspopup="menu"
                                            data-testid={`ag-sheet-more-${item.item_key}`}
                                            onClick={(e) => {
                                              e.stopPropagation();
                                              openMenuAtElement(e.currentTarget, buildItemMenuEntries(item));
                                            }}
                                          >
                                            ⋯
                                          </button>
                                        </div>
                                      </td>
                                    );
                                  default:
                                    return null;
                                }
                              })}
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </SpreadsheetScrollFrame>
              </div>
            ) : (
              <>
                {boxesCols.button}
                {boxesCols.panel}
                <div className="ag-urgency-groups" data-testid="ag-urgency-groups">
                  {urgencyGroups.map((group) => {
                    const meta = urgencyMetaByKey.get(group.key)!;
                    const headingId = `ag-urgency-heading-${group.key}`;
                    return (
                      <section
                        key={group.key}
                        className={`ag-urgency-group ag-urgency-group--${group.key}`}
                        data-testid={`ag-urgency-group-${group.key}`}
                        aria-labelledby={headingId}
                      >
                        <div
                          className="ag-urgency-group-header"
                          data-testid={`ag-urgency-header-${group.key}`}
                        >
                          <h3 id={headingId} className="ag-urgency-group-title">
                            <span className={`badge ${meta.badgeClass}`}>
                              {group.key === "overdue" ? (
                                <svg width="11" height="11" viewBox="0 0 12 12" aria-hidden="true">
                                  <path d="M6 1L11 10H1L6 1Z" fill="currentColor" />
                                </svg>
                              ) : (
                                <svg width="11" height="11" viewBox="0 0 12 12" aria-hidden="true">
                                  <circle cx="6" cy="6" r="4.5" fill="currentColor" />
                                </svg>
                              )}
                              <span>{t(meta.labelKey)}</span>
                            </span>
                            <span className="ag-urgency-group-sep" aria-hidden="true">
                              ·
                            </span>
                            <span
                              className="ag-urgency-group-count mono-num"
                              data-testid={`ag-urgency-count-${group.key}`}
                            >
                              {formatInteger(locale, group.items.length)}
                            </span>
                          </h3>
                        </div>
                        <div className="table-wrap">
                          <table className="data-table">
                            <thead>
                              <tr onContextMenu={boxesCols.onHeaderContextMenu}>
                                {boxesCols.visibleIds.map((colId) => {
                                  switch (colId) {
                                    case "status":
                                      return <th key={colId} scope="col">{t("sheet-col-status")}</th>;
                                    case "title":
                                      return <th key={colId} scope="col">{t("sheet-col-title")}</th>;
                                    case "owner":
                                      return <th key={colId} scope="col">{t("sheet-col-owner")}</th>;
                                    case "timing":
                                      return <th key={colId} scope="col">{t("sheet-col-timing")}</th>;
                                    case "actions":
                                      return (
                                        <th key={colId} scope="col" className="spreadsheet-th--actions ag-row-nav-cell">
                                          {t("sheet-col-actions")}
                                        </th>
                                      );
                                    default:
                                      return null;
                                  }
                                })}
                              </tr>
                            </thead>
                            <tbody>
                              {group.items.map((item) => {
                                const details = renderTimingAndAmount(item);
                                const targetScreen = targetScreenForReminder(item, signupBonuses);
                                const canNavigate = Boolean(targetScreen && navigateToScreen);
                                const screenLabel = targetScreen
                                  ? t(SCREEN_NAV_LABEL_KEY[targetScreen])
                                  : null;
                                const openLabel = screenLabel
                                  ? t("ag-open-in-screen", { screen: screenLabel })
                                  : null;
                                const openAria = screenLabel
                                  ? t("ag-open-in-screen-aria", {
                                      title: item.title,
                                      screen: screenLabel,
                                    })
                                  : undefined;
                                const rowStyle = {
                                  "--owner-accent": renderOwnerAccent(item),
                                } as CSSProperties;
                                return (
                                  <tr
                                    key={item.item_key}
                                    className={
                                      canNavigate ? "row-owner-bar ag-row--navigable" : "row-owner-bar"
                                    }
                                    style={rowStyle}
                                    data-testid={`ag-item-${item.item_key}`}
                                    onClick={
                                      canNavigate && targetScreen && navigateToScreen
                                        ? (e) => {
                                            if (!isInteractiveRowTarget(e.target)) {
                                              navigateToScreen(targetScreen);
                                            }
                                          }
                                        : undefined
                                    }
                                    onContextMenu={(e) => handleItemContextMenu(e, item)}
                                  >
                                    {boxesCols.visibleIds.map((colId) => {
                                      switch (colId) {
                                        case "status":
                                          return (
                                            <td key={colId}>
                                              <div className="inline-meta">
                                                <span
                                                  className={`badge ${item.overdue ? "badge--stale" : "badge--aging"}`}
                                                  data-testid={`ag-status-${item.item_key}`}
                                                >
                                                  {item.overdue ? (
                                                    <svg width="11" height="11" viewBox="0 0 12 12" aria-hidden="true">
                                                      <path d="M6 1L11 10H1L6 1Z" fill="currentColor" />
                                                    </svg>
                                                  ) : (
                                                    <svg width="11" height="11" viewBox="0 0 12 12" aria-hidden="true">
                                                      <circle cx="6" cy="6" r="4.5" fill="currentColor" />
                                                    </svg>
                                                  )}
                                                  <span>
                                                    {item.overdue
                                                      ? t("ag-status-overdue")
                                                      : t("ag-status-upcoming")}
                                                  </span>
                                                </span>
                                                <span className="badge" data-testid={`ag-kind-${item.item_key}`}>
                                                  {localizeKind(item.kind)}
                                                </span>
                                              </div>
                                            </td>
                                          );
                                        case "title":
                                          return (
                                            <td key={colId}>
                                              <strong>{item.title}</strong>
                                              {item.subtitle && (
                                                <div className="muted-text">{item.subtitle}</div>
                                              )}
                                            </td>
                                          );
                                        case "owner":
                                          return <td key={colId}>{renderOwnerCell(item)}</td>;
                                        case "timing":
                                          return (
                                            <td key={colId}>
                                              <div className="stack-xs">
                                                {details.map((line, idx) => {
                                                  const baseClass = idx === 0 ? "mono" : "muted-text";
                                                  return (
                                                    <MaskedValue
                                                      key={idx}
                                                      value={line.text}
                                                      masked={Boolean(line.isAmount && maskAmounts)}
                                                      className={baseClass}
                                                    />
                                                  );
                                                })}
                                              </div>
                                            </td>
                                          );
                                        case "actions":
                                          return (
                                            <td key={colId} className="ag-row-nav-cell">
                                              {targetScreen && openLabel && (
                                                <button
                                                  type="button"
                                                  className="btn-sm btn-subtle ag-row-nav-cue"
                                                  data-testid={`ag-open-${item.item_key}`}
                                                  aria-label={openAria}
                                                  onClick={(e) => {
                                                    e.stopPropagation();
                                                    // The column only exists when navigation is wired.
                                                    navigateToScreen?.(targetScreen);
                                                  }}
                                                >
                                                  <span>{openLabel}</span>
                                                  <span className="ag-row-nav-arrow" aria-hidden="true">
                                                    →
                                                  </span>
                                                </button>
                                              )}
                                            </td>
                                          );
                                        default:
                                          return null;
                                      }
                                    })}
                                  </tr>
                                );
                              })}
                            </tbody>
                          </table>
                        </div>
                      </section>
                    );
                  })}
                </div>
              </>
            )}
          </div>
        </>
      ) : (
        /* Lead times & OS notifications settings panel */
        <LedgerWriteForm
          className="panel"
          data-testid="ag-settings-form"
          onSubmit={(e) => void handleSaveSettings(e)}
        >
          <div className="screen-header">
            <div>
              <h3>{t("ag-settings-title")}</h3>
              <p className="muted-text">{t("ag-settings-subtitle")}</p>
            </div>
            <button
              type="button"
              className="btn-sm btn-subtle"
              data-testid="ag-settings-reset-btn"
              onClick={() => setDraft({ ...SPEC_DEFAULT_SETTINGS })}
            >
              {t("ag-settings-reset-defaults")}
            </button>
          </div>

          <RemindersSettingsFields
            draft={draft}
            onChange={setDraft}
            disabled={settingsBusy}
            gridClassName="form-grid"
          />

          <div className="form-actions">
            <button type="submit" className="btn-primary" disabled={settingsBusy} aria-busy={settingsBusy || undefined}>
              {t("dialog-save")}
            </button>
          </div>
        </LedgerWriteForm>
      )}
    </section>
  );
});
