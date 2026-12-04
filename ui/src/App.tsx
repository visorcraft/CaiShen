import {
  Fragment,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
} from "react";
import caishenIconUrl from "@/assets/caishen-icon.png";
import { ScreenErrorBoundary } from "@/hooks/ScreenErrorBoundary";
import { ignoredPeopleForScreen, type ActiveScreen } from "@/hooks/appDefaults";
import {
  ALT_NUMBER_SCREENS,
  NAV_GROUP_ID_SET,
  NAV_GROUP_LABEL_KEY,
  NAV_GROUP_ORDER,
  SCREEN_NAV_LABEL_KEY,
  buildNavItems,
  normalizeHiddenNavScreens,
  normalizeSidebarLayout,
  sidebarEntryGroup,
  type AltNavDigit,
  type NavGroupId,
  type NavItem,
} from "@/hooks/appNav";
import { useBookSession } from "@/hooks/useBookSession";
import { useDevicePreferences } from "@/hooks/useDevicePreferences";
import { scopeAccountView, scopeBudget, scopeEducation, scopePersonRows } from "@/hooks/ignoredPageData";
import { GlobalPersonFilterProvider } from "@/hooks/useGlobalPersonFilter";
import { LedgerReadOnlyContext } from "./components/LedgerWriteControls";
import { SearchTargetContext, useFocusSearchTarget } from "@/hooks/useSearchTarget";
import { GlobalPersonFilter } from "./components/GlobalPersonFilter";
import { TableColumnsProvider } from "./components/TableColumns";
import { useGlobalShortcuts } from "@/hooks/useGlobalShortcuts";
import { I18nProvider, resolveLocale, useI18n } from "@/i18n/I18nProvider";
import { defaultClient, type CaiShenClient } from "@/ipc/client";
import type {
  AccountRowDto,
  BookStatusDto,
  DeviceSettingsDto,
  FooterDto,
  RegisterLayoutDto,
  ViewMode,
} from "@/ipc/types";
import type { DensityMode } from "@/themes/themes";
import { AddAccountDialog, defaultAccountKindForScreen } from "./components/AddAccountDialog";
import { AddPersonDialog } from "./components/AddPersonDialog";
import { AgendaScreen } from "./components/AgendaScreen";
import { AttachmentsDrawer } from "./components/AttachmentsDrawer";
import { BackToTopButton } from "./components/BackToTopButton";
import { BackupExportScreen } from "./components/BackupExportScreen";
import { BenefitsScreen } from "./components/BenefitsScreen";
import { BudgetScreen } from "./components/BudgetScreen";
import { CardsCashExtrasScreen } from "./components/CardsCashExtrasScreen";
import { CommandPalette } from "./components/CommandPalette";
import {
  ContextMenuProvider,
  useContextMenu,
  usePageContextMenu,
  type ContextMenuEntry,
} from "./components/ContextMenu";
import { ContributionsScreen } from "./components/ContributionsScreen";
import { CustomColumnsModal } from "./components/CustomColumnsModal";
import { DisconnectedScreen } from "./components/DisconnectedScreen";
import { EducationScreen } from "./components/EducationScreen";
import { IdentityScoresScreen } from "./components/IdentityScoresScreen";
import { InsuranceVehiclesScreen } from "./components/InsuranceVehiclesScreen";
import { InvestmentsQuotesScreen } from "./components/InvestmentsQuotesScreen";
import {
  LiveAnnouncerRegion,
  announcePolite,
  clearAnnouncement,
} from "./components/LiveAnnouncer";
import { LoansPropertyScreen } from "./components/LoansPropertyScreen";
import { ScreenChromeProvider } from "./components/ScreenHeader";
import { ScreenLoadingSkeleton } from "./components/LoadingSkeleton";
import { LockCurtain } from "./components/LockCurtain";
import { PrivacyMaskProvider } from "./components/MaskedValue";
import { ConfirmDialogProvider, dismissConfirmDialog } from "./components/ConfirmDialog";
import { LoyaltyScreen } from "./components/LoyaltyScreen";
import { MOBILE_PRIMARY_SCREEN_SET, MobileBottomNav } from "./components/MobileBottomNav";
import { NavScreenIcon, ReorderIcon, SidebarActionIcon, SidebarToggleIcon } from "./components/NavIcons";
import { NeedsReviewScreen } from "./components/NeedsReviewScreen";
import { NetWorthScreen } from "./components/NetWorthScreen";
import { PersonRequiredGate } from "./components/PersonRequiredGate";
import { RegisterGrid } from "./components/RegisterGrid";
import { filterRegisterRowsByKindGroup } from "./components/registerKinds";
import { RetirementEducationScreen } from "./components/RetirementEducationScreen";
import { RowDetailDrawer } from "./components/RowDetailDrawer";
import { SearchBar } from "./components/SearchBar";
import { StatusBanner } from "./components/StatusBanner";
import { QuickAppearanceBar } from "./components/SettingsModal";
import {
  SettingsPage,
  VIEW_LAYOUT_RESET_EVENT,
  type SettingsBladeId,
} from "./components/SettingsPage";
import { SetupWizard } from "./components/SetupWizard";
import { SidebarLayoutDialog } from "./components/SidebarLayoutDialog";
import { ShortcutsModal } from "./components/ShortcutsModal";
import { formatShortcut } from "./components/shortcutFormat";
import { TaxScreen } from "./components/TaxScreen";
import { ToastProvider, useToast } from "./components/ToastProvider";
import { UnlockScreen } from "./components/UnlockScreen";

const PERSON_REQUIRED_SCREENS: ReadonlySet<ActiveScreen> = new Set<ActiveScreen>([
  "register",
  "credit-cards",
  "bank-accounts",
  "investments",
  "retirement",
  "education",
  "benefits",
  "assets-property",
  "insurance",
  "budget",
  "contributions",
  "tax",
  "loyalty",
  "identity",
]);

const SIDEBAR_COLLAPSED_STORAGE_KEY = "caishen.sidebarCollapsed";
const HEADER_COLLAPSED_STORAGE_KEY = "caishen.headerCollapsed";
const FOOTER_COLLAPSED_STORAGE_KEY = "caishen.footerCollapsed";
const SIDEBAR_COLLAPSED_SECTIONS_STORAGE_KEY = "caishen.sidebar.collapsedSections";

const ALT_DIGIT_BY_SCREEN: Partial<Record<ActiveScreen, AltNavDigit>> = {};
for (const [digit, screen] of Object.entries(ALT_NUMBER_SCREENS) as Array<
  [string, ActiveScreen]
>) {
  ALT_DIGIT_BY_SCREEN[screen] = Number(digit) as AltNavDigit;
}

type CollapsedNavSections = Partial<Record<NavGroupId, boolean>>;

function extractBookFolderName(bookPath: string | null | undefined): string | null {
  if (!bookPath) {
    return null;
  }
  const trimmed = bookPath.trim().replace(/[/\\]+$/, "");
  if (!trimmed) {
    return null;
  }
  const segments = trimmed.split(/[/\\]+/).filter(Boolean);
  return segments[segments.length - 1] ?? null;
}

function readPersistedCollapsed(key: string): boolean {
  try {
    if (typeof window === "undefined" || !window.localStorage) {
      return false;
    }
    return window.localStorage.getItem(key) === "true";
  } catch {
    return false;
  }
}

function readPersistedOptionalCollapsed(key: string): boolean | undefined {
  try {
    if (typeof window === "undefined" || !window.localStorage) {
      return undefined;
    }
    const value = window.localStorage.getItem(key);
    if (value === "true") {
      return true;
    }
    if (value === "false") {
      return false;
    }
    return undefined;
  } catch {
    return undefined;
  }
}

function writePersistedCollapsed(key: string, collapsed: boolean): void {
  try {
    if (typeof window === "undefined" || !window.localStorage) {
      return;
    }
    window.localStorage.setItem(
      key,
      collapsed ? "true" : "false",
    );
  } catch {
    // Ignore storage errors in restricted WebViews or test environments.
  }
}

function readPersistedCollapsedSections(): CollapsedNavSections {
  try {
    if (typeof window === "undefined" || !window.localStorage) {
      return {};
    }
    const raw = window.localStorage.getItem(SIDEBAR_COLLAPSED_SECTIONS_STORAGE_KEY);
    if (!raw) {
      return {};
    }
    const parsed: unknown = JSON.parse(raw);
    const result: CollapsedNavSections = {};
    if (Array.isArray(parsed)) {
      for (const entry of parsed) {
        if (typeof entry === "string" && NAV_GROUP_ID_SET.has(entry)) {
          result[entry as NavGroupId] = true;
        }
      }
      return result;
    }
    if (parsed && typeof parsed === "object") {
      for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
        if (value === true && NAV_GROUP_ID_SET.has(key)) {
          result[key as NavGroupId] = true;
        }
      }
    }
    return result;
  } catch {
    return {};
  }
}

function writePersistedCollapsedSections(collapsed: CollapsedNavSections): void {
  try {
    if (typeof window === "undefined" || !window.localStorage) {
      return;
    }
    const ids = NAV_GROUP_ORDER.filter((groupId) => collapsed[groupId] === true);
    window.localStorage.setItem(SIDEBAR_COLLAPSED_SECTIONS_STORAGE_KEY, JSON.stringify(ids));
  } catch {
    // Ignore storage errors in restricted WebViews or test environments.
  }
}

function isVisibleFilterInput(input: HTMLInputElement): boolean {
  if (input.disabled || input.hidden || input.type === "hidden") {
    return false;
  }
  if (input.closest('[hidden], [aria-hidden="true"]')) {
    return false;
  }
  if (typeof window !== "undefined" && typeof window.getComputedStyle === "function") {
    const style = window.getComputedStyle(input);
    if (style.display === "none" || style.visibility === "hidden") {
      return false;
    }
  }
  return true;
}

function findFirstVisibleFilterInput(root: ParentNode | null): HTMLInputElement | null {
  if (!root) {
    return null;
  }
  const candidates = root.querySelectorAll<HTMLInputElement>(
    'input[data-screen-filter-input="true"]:not([disabled])',
  );
  for (const input of candidates) {
    if (isVisibleFilterInput(input)) {
      return input;
    }
  }
  return null;
}

interface AppInnerProps {
  client: CaiShenClient;
  settings: DeviceSettingsDto;
  onUpdateSettings: (next: DeviceSettingsDto) => void;
  onSaveRegisterLayout: (registerKey: string, layout: RegisterLayoutDto) => void;
  onRecordRecentBook: (bookPath: string) => void;
  onRefreshHostedRecents: () => void;
  onFlushSettingsSave: () => void;
}

function AppInner({
  client,
  settings,
  onUpdateSettings,
  onSaveRegisterLayout,
  onRecordRecentBook,
  onRefreshHostedRecents,
  onFlushSettingsSave,
}: AppInnerProps) {
  const { t, formatInt, locale } = useI18n();
  const { closeContextMenu } = useContextMenu();
  const { pushToast, clearToasts, setLocked: setToastLocked } = useToast();
  const [sidebarEditorEpoch, setSidebarEditorEpoch] = useState<number | null>(null);
  const [settingsBlade, setSettingsBlade] = useState<SettingsBladeId | null>(null);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  const [manualSidebarCollapsed, setManualSidebarCollapsed] = useState(() => readPersistedCollapsed(SIDEBAR_COLLAPSED_STORAGE_KEY));
  const [spreadsheetSidebarOverride, setSpreadsheetSidebarOverride] = useState(false);
  const [manualHeaderCollapsed, setManualHeaderCollapsed] = useState(() =>
    readPersistedCollapsed(HEADER_COLLAPSED_STORAGE_KEY),
  );
  const [spreadsheetHeaderOverride, setSpreadsheetHeaderOverride] = useState(false);
  const [fullSheetFocus, setFullSheetFocus] = useState(false);
  const [footerCollapsed, setFooterCollapsed] = useState<boolean | undefined>(() =>
    readPersistedOptionalCollapsed(FOOTER_COLLAPSED_STORAGE_KEY),
  );
  const [collapsedSections, setCollapsedSections] = useState<CollapsedNavSections>(
    readPersistedCollapsedSections,
  );
  const topbarRef = useRef<HTMLElement | null>(null);
  const mainContentRef = useRef<HTMLElement | null>(null);
  const primaryNavRef = useRef<HTMLElement | null>(null);

  const openSettings = useCallback(() => setSettingsBlade("appearance"), []);
  const openSettingsBlade = useCallback((blade: SettingsBladeId) => setSettingsBlade(blade), []);
  const openLedgerSecuritySettings = useCallback(() => setSettingsBlade("ledger-security"), []);
  const closeSettings = useCallback(() => setSettingsBlade(null), []);
  const openShortcuts = useCallback(() => {
    setCommandPaletteOpen(false);
    setShortcutsOpen(true);
  }, []);
  const closeShortcuts = useCallback(() => setShortcutsOpen(false), []);
  const openCommandPalette = useCallback(() => {
    setShortcutsOpen(false);
    setCommandPaletteOpen(true);
  }, []);
  const closeCommandPalette = useCallback(() => setCommandPaletteOpen(false), []);
  const handleBeforeLockOrPurge = useCallback(() => {
    dismissConfirmDialog();
    closeContextMenu();
    clearToasts();
    clearAnnouncement();
    setShortcutsOpen(false);
    setCommandPaletteOpen(false);
    setSettingsBlade(null);
    setSpreadsheetSidebarOverride(false);
    setSpreadsheetHeaderOverride(false);
    setFullSheetFocus(false);
  }, [clearToasts, closeContextMenu]);

  const session = useBookSession({
    client,
    settings,
    onFlushSettingsSave,
    onBeforeLockOrPurge: handleBeforeLockOrPurge,
  });
  useFocusSearchTarget(mainContentRef, session.searchTarget);
  const { setFilter } = session;
  const setGlobalPersonId = useCallback((personId: number | null) => {
    setFilter((prev) => (prev.person_id ?? null) === personId ? prev : { ...prev, person_id: personId });
  }, [setFilter]);
  const ignoredPersonIds = ignoredPeopleForScreen(settings, session.screen);
  const ignoredPeople = useMemo(() => new Set(ignoredPersonIds), [ignoredPersonIds]);
  const changeIgnoredPersonIds = (next: number[]) => {
    if (session.screen === "contributions") {
      onUpdateSettings({ ...settings, contributions_ignored_person_ids: next });
    } else {
      onUpdateSettings({
        ...settings,
        ignored_person_ids_by_screen: { ...settings.ignored_person_ids_by_screen, [session.screen]: next },
      });
    }
  };
  const selectedPersonId = session.filter.person_id ?? null;
  const globalPersonId = selectedPersonId !== null &&
    session.people.some((person) => person.id === selectedPersonId && !person.archived) &&
    !ignoredPeople.has(selectedPersonId)
    ? selectedPersonId
    : null;
  const accountScope = useCallback(<T, V extends { rows: T[]; footer: FooterDto }>(
    view: V & { rows: T[] }, account: (row: T) => AccountRowDto,
    owners?: (row: T) => readonly number[],
  ) => scopeAccountView(view, ignoredPeople, account, globalPersonId, session.reportingCurrency, session.today, owners),
  [ignoredPeople, globalPersonId, session.reportingCurrency, session.today]);
  const scopedRegister = useMemo(() => accountScope(session.accountsView, (row) => row), [accountScope, session.accountsView]);
  const scopedReview = useMemo(() => accountScope(session.reviewData, (row) => row), [accountScope, session.reviewData]);
  const scopedCards = useMemo(() => accountScope(session.cardsView, (row) => row.account), [accountScope, session.cardsView]);
  const scopedCash = useMemo(() => accountScope(session.cashView, (row) => row.account), [accountScope, session.cashView]);
  const scopedInvestments = useMemo(() => accountScope(session.investmentsView, (row) => row.account), [accountScope, session.investmentsView]);
  const scopedRetirement = useMemo(() => accountScope(session.retirementView, (row) => row.account,
    session.screen === "education" ? (row) => [...row.account.owner_ids, ...row.beneficiaries.map((item) => item.person_id)] : undefined),
  [accountScope, session.retirementView, session.screen]);
  const scopedLoans = useMemo(() => accountScope(session.loansView, (row) => row.account), [accountScope, session.loansView]);
  const scopedProperties = useMemo(() => ignoredPeople.size ? ({
    ...session.propertiesView,
    rows: scopePersonRows(session.propertiesView.rows, ignoredPeople, (row) => row.owner_ids),
  }) : session.propertiesView, [ignoredPeople, session.propertiesView]);
  const scopedAgenda = useMemo(() => ignoredPeople.size ? ({
    ...session.agendaView,
    items: scopePersonRows(session.agendaView.items, ignoredPeople, (row) => row.owner_ids.length ? row.owner_ids : row.person_id),
  }) : session.agendaView, [ignoredPeople, session.agendaView]);
  const scopedVehicles = useMemo(() => scopePersonRows(session.vehicles, ignoredPeople, (row) => row.owner_person_id), [session.vehicles, ignoredPeople]);
  const scopedPolicies = useMemo(() => scopePersonRows(session.policies, ignoredPeople, (row) => row.owner_ids), [session.policies, ignoredPeople]);
  const scopedBenefits = useMemo(() => scopePersonRows(session.benefits, ignoredPeople, (row) => row.person_id), [session.benefits, ignoredPeople]);
  const scopedDocuments = useMemo(() => scopePersonRows(session.identityDocuments, ignoredPeople, (row) => row.person_id), [session.identityDocuments, ignoredPeople]);
  const scopedScores = useMemo(() => scopePersonRows(session.creditScores, ignoredPeople, (row) => row.person_id), [session.creditScores, ignoredPeople]);
  const scopedLatestScores = useMemo(() => scopePersonRows(session.latestCreditScores, ignoredPeople, (row) => row.person_id), [session.latestCreditScores, ignoredPeople]);
  const scopedPrograms = useMemo(() => scopePersonRows(session.loyaltyPrograms, ignoredPeople, (row) => row.owner_ids), [session.loyaltyPrograms, ignoredPeople]);
  const scopedActivities = useMemo(() => {
    if (scopedPrograms === session.loyaltyPrograms) return session.loyaltyActivities;
    const programIds = new Set(scopedPrograms.map((row) => row.id));
    return session.loyaltyActivities.filter((row) => programIds.has(row.program_id));
  }, [scopedPrograms, session.loyaltyPrograms, session.loyaltyActivities]);
  const scopedSignupBonuses = useMemo(() => {
    if (!ignoredPeople.size) return session.signupBonuses;
    const hiddenAccountIds = new Set(
      [session.cardsView, session.cashView, session.investmentsView, session.retirementView]
        .flatMap((view) => view.rows.map((row) => row.account))
        .concat(session.accountsView.rows)
        .filter((account) => account.owner_ids.length && account.owner_ids.every((id) => ignoredPeople.has(id)))
        .map((account) => account.id),
    );
    return session.signupBonuses.filter((bonus) => !hiddenAccountIds.has(bonus.account_id));
  }, [ignoredPeople, session.signupBonuses, session.cardsView, session.cashView, session.investmentsView, session.retirementView, session.accountsView.rows]);
  const scopedBudget = useMemo(() => session.screen === "budget"
    ? scopeBudget(session.budgetView, ignoredPeople, session.accountsView.rows, session.propertiesView.rows, session.policies)
    : session.budgetView,
  [session.screen, session.budgetView, ignoredPeople, session.accountsView.rows, session.propertiesView.rows, session.policies]);
  const scopedEducation = useMemo(() => scopeEducation(session.educationOverview, ignoredPeople), [session.educationOverview, ignoredPeople]);
  const viewMode: ViewMode = settings.view_mode ?? "boxes";
  const autoCollapseSidebar =
    viewMode === "spreadsheet" && settings.auto_collapse_sidebar_in_spreadsheet === true;
  const autoCollapseHeader =
    viewMode === "spreadsheet" && settings.auto_collapse_header_in_spreadsheet === true;
  const sidebarCollapsed =
    fullSheetFocus || (autoCollapseSidebar ? !spreadsheetSidebarOverride : manualSidebarCollapsed);
  const headerCollapsed =
    fullSheetFocus || (autoCollapseHeader ? !spreadsheetHeaderOverride : manualHeaderCollapsed);
  const maskAmounts = settings.mask_amounts ?? false;
  const enterAdvancesRow = settings.inline_quick_save_on_enter ?? true;
  const showZeroBalances = settings.show_zero_balances ?? true;
  const confirmBeforeDelete = settings.confirm_before_delete ?? true;
  const hiddenNavScreens = useMemo(
    () => normalizeHiddenNavScreens(settings.hidden_nav_screens),
    [settings.hidden_nav_screens],
  );
  const hiddenNavScreenSet = useMemo(
    () => new Set<string>(hiddenNavScreens),
    [hiddenNavScreens],
  );
  const showSidebarCounts = settings.show_sidebar_counts ?? true;
  const handleChangeViewMode = useCallback(
    (nextMode: ViewMode) => {
      if (nextMode === viewMode) {
        return;
      }
      onUpdateSettings({ ...settings, view_mode: nextMode });
      announcePolite(
        nextMode === "spreadsheet"
          ? t("announce-view-spreadsheet")
          : t("announce-view-boxes"),
      );
    },
    [onUpdateSettings, settings, t, viewMode],
  );
  const handleToggleViewMode = useCallback(() => {
    const nextMode: ViewMode = viewMode === "spreadsheet" ? "boxes" : "spreadsheet";
    onUpdateSettings({
      ...settings,
      view_mode: nextMode,
    });
    announcePolite(
      nextMode === "spreadsheet"
        ? t("announce-view-spreadsheet")
        : t("announce-view-boxes"),
    );
    pushToast({
      kind: "info",
      text:
        nextMode === "spreadsheet"
          ? t("palette-toast-view-spreadsheet")
          : t("palette-toast-view-boxes"),
    });
  }, [onUpdateSettings, pushToast, settings, t, viewMode]);
  const handleToggleMaskAmounts = useCallback(() => {
    const nextMasked = !maskAmounts;
    onUpdateSettings({
      ...settings,
      mask_amounts: nextMasked,
    });
    announcePolite(
      nextMasked ? t("announce-amounts-masked") : t("announce-amounts-visible"),
    );
  }, [maskAmounts, onUpdateSettings, settings, t]);
  const handleToggleShowZeroBalances = useCallback(
    (nextShowZero: boolean) => {
      if (nextShowZero === showZeroBalances) {
        return;
      }
      onUpdateSettings({
        ...settings,
        show_zero_balances: nextShowZero,
      });
      announcePolite(
        nextShowZero ? t("announce-hide-zero-off") : t("announce-hide-zero-on"),
      );
    },
    [onUpdateSettings, settings, showZeroBalances, t],
  );
  const handlePaletteToggleShowZeroBalances = useCallback(() => {
    const nextShowZero = !showZeroBalances;
    handleToggleShowZeroBalances(nextShowZero);
    pushToast({
      kind: "info",
      text: nextShowZero ? t("palette-toast-hide-zero-off") : t("palette-toast-hide-zero-on"),
    });
  }, [handleToggleShowZeroBalances, pushToast, showZeroBalances, t]);
  const handlePaletteToggleHighContrast = useCallback(() => {
    const nextContrast = !settings.high_contrast;
    onUpdateSettings({
      ...settings,
      high_contrast: nextContrast,
    });
    const text = nextContrast ? t("palette-toast-contrast-on") : t("palette-toast-contrast-off");
    announcePolite(text);
    pushToast({
      kind: "info",
      text,
    });
  }, [onUpdateSettings, pushToast, settings, t]);
  const handlePaletteCycleDensity = useCallback(() => {
    const nextDensity: DensityMode =
      settings.density === "compact"
        ? "normal"
        : settings.density === "normal"
          ? "spacious"
          : "compact";
    onUpdateSettings({
      ...settings,
      density: nextDensity,
    });
    const densityLabel =
      nextDensity === "compact"
        ? t("settings-density-compact")
        : nextDensity === "spacious"
          ? t("settings-density-spacious")
          : t("settings-density-normal");
    const text = t("palette-toast-density", { density: densityLabel });
    announcePolite(text);
    pushToast({
      kind: "info",
      text,
    });
  }, [onUpdateSettings, pushToast, settings, t]);
  const handleToggleLocale = useCallback(() => {
    const nextLang = locale.toLowerCase().startsWith("th") ? "en" : "th";
    onUpdateSettings({
      ...settings,
      language: nextLang,
    });
    announcePolite(
      nextLang === "th" ? t("announce-locale-th") : t("announce-locale-en"),
    );
    pushToast({
      kind: "info",
      text: nextLang === "th" ? t("palette-toast-locale-th") : t("palette-toast-locale-en"),
    });
  }, [locale, onUpdateSettings, pushToast, settings, t]);
  const handleBookUnlocked = useCallback(
    (status: BookStatusDto, opts?: { newlyCreated?: boolean }) => {
      if (status.mode === "hosted" && status.host_url) {
        onRefreshHostedRecents();
      } else if (status.path && status.mode !== "hosted") {
        onRecordRecentBook(status.path);
      }
      session.handleBookUnlocked(status, opts);
    },
    [onRecordRecentBook, onRefreshHostedRecents, session.handleBookUnlocked],
  );
  const handleRemoveRecentBook = useCallback(
    (bookPath: string) => {
      const currentRecent = settings.recent_books ?? [];
      const nextRecent = currentRecent.filter((entry) => entry !== bookPath);
      if (nextRecent.length === currentRecent.length) {
        return;
      }
      onUpdateSettings({
        ...settings,
        recent_books: nextRecent,
      });
    },
    [onUpdateSettings, settings],
  );
  const handleRemoveRecentHostedBook = useCallback(
    (url: string) => {
      onUpdateSettings({
        ...settings,
        recent_hosted_books: settings.recent_hosted_books?.filter((entry) => entry.url !== url),
      });
    },
    [onUpdateSettings, settings],
  );
  const isInteractiveUnlocked =
    session.bookStatus.unlocked && !session.lockCurtain && !session.bookStatus.disconnected;

  const activePeopleCount = useMemo(
    () => session.people.filter((p) => !p.archived).length,
    [session.people],
  );

  // Close Settings cleanly if the lock curtain mounts (e.g. idle or background lock).
  useEffect(() => {
    if (session.lockCurtain) {
      setSettingsBlade(null);
    }
  }, [session.lockCurtain]);

  // Synchronously clear all toasts and live announcements whenever lockEpoch advances (lock / session switch).
  useLayoutEffect(() => {
    clearToasts();
    clearAnnouncement();
  }, [clearToasts, session.lockEpoch]);

  // Synchronously dismiss any open context menu, toasts, live announcements, shortcuts modal, or command palette
  // on lock, disconnect, screen change, Setup Wizard toggle, or Settings toggle so
  // unlocked overlays never persist above LockCurtain.
  useLayoutEffect(() => {
    closeContextMenu();
    if (
      !session.bookStatus.unlocked ||
      session.lockCurtain !== null ||
      session.bookStatus.disconnected
    ) {
      clearToasts();
      clearAnnouncement();
    }
    if (
      !session.bookStatus.unlocked ||
      session.lockCurtain !== null ||
      session.bookStatus.disconnected ||
      settingsBlade !== null ||
      session.setupWizardOpen
    ) {
      setShortcutsOpen(false);
      setCommandPaletteOpen(false);
    }
  }, [
    clearToasts,
    closeContextMenu,
    session.lockEpoch,
    session.bookStatus.unlocked,
    session.isReadOnlyMismatch,
    session.searchNavigationId,
    session.lockCurtain,
    session.bookStatus.disconnected,
    session.screen,
    session.setupWizardOpen,
    settingsBlade,
  ]);

  const openAddPerson = useCallback(() => {
    if (!session.isReadOnlyMismatch) session.setAddPersonOpen(true);
  }, [session.isReadOnlyMismatch, session.setAddPersonOpen]);
  const closeAddPerson = useCallback(() => session.setAddPersonOpen(false), [session.setAddPersonOpen]);
  const openAddAccount = useCallback(() => {
    if (!session.isReadOnlyMismatch) session.setAddAccountOpen(true);
  }, [session.isReadOnlyMismatch, session.setAddAccountOpen]);
  const closeAddAccount = useCallback(() => session.setAddAccountOpen(false), [session.setAddAccountOpen]);
  const handleSwitchAccountToAddPerson = useCallback(() => {
    closeAddAccount();
    openAddPerson();
  }, [closeAddAccount, openAddPerson]);
  const closeCustomColumns = useCallback(
    () => session.setCustomColumnsOpen(false),
    [session.setCustomColumnsOpen],
  );
  const closeAttachments = useCallback(
    () => session.setAttachmentTarget(null),
    [session.setAttachmentTarget],
  );
  const handleCoreCreated = useCallback(() => {
    void session.handleCoreEntityCreated();
  }, [session.handleCoreEntityCreated]);
  const [manualRefreshVersion, setManualRefreshVersion] = useState(0);
  const handleManualRefreshClick = useCallback(() => {
    setManualRefreshVersion((version) => version + 1);
    void session.handleManualRefresh();
  }, [session.handleManualRefresh]);
  const handlePaletteRefresh = useCallback(() => {
    handleManualRefreshClick();
    pushToast({
      kind: "info",
      text: t("palette-toast-refresh"),
    });
  }, [handleManualRefreshClick, pushToast, t]);

  const handleLaunchWizardFromSettings = useCallback(() => {
    setSettingsBlade(null);
    session.openSetupWizard();
  }, [session.openSetupWizard]);

  const focusGlobalSearch = useCallback(() => {
    if (settingsBlade !== null || session.setupWizardOpen) {
      return;
    }
    const input = topbarRef.current?.querySelector<HTMLInputElement>(
      'input[type="text"], input[type="search"]',
    );
    if (input) {
      input.focus();
      input.select();
    }
  }, [session.setupWizardOpen, settingsBlade]);

  const handleSkipToMain = useCallback((e: ReactMouseEvent<HTMLAnchorElement>) => {
    e.preventDefault();
    const target = mainContentRef.current ?? document.getElementById("main-content");
    target?.focus();
  }, []);

  const handleSkipToSearch = useCallback(
    (e: ReactMouseEvent<HTMLAnchorElement>) => {
      e.preventDefault();
      const target = document.getElementById("global-search-input");
      if (target instanceof HTMLInputElement) {
        target.focus();
        target.select();
        return;
      }
      focusGlobalSearch();
    },
    [focusGlobalSearch],
  );

  const handleSkipToNav = useCallback((e: ReactMouseEvent<HTMLAnchorElement>) => {
    e.preventDefault();
    const nav = primaryNavRef.current ?? document.getElementById("primary-nav");
    if (nav) {
      const activeItem =
        nav.querySelector<HTMLElement>('.nav-item[aria-current="page"]') ??
        nav.querySelector<HTMLElement>(".nav-item");
      if (activeItem) {
        activeItem.focus();
        return;
      }
      nav.focus();
      return;
    }
    const mobileTarget = document.querySelector<HTMLElement>(
      '.mobile-bottom-nav [aria-current="page"], .mobile-bottom-nav button',
    );
    mobileTarget?.focus();
  }, []);

  const focusActiveScreenFilter = useCallback(() => {
    if (session.setupWizardOpen || typeof document === "undefined") {
      return;
    }
    if (settingsBlade !== null) {
      const settingsMain = document.querySelector<HTMLElement>("main.settings-main");
      const settingsRoot = document.querySelector<HTMLElement>('[data-testid="settings-page"]');
      const target =
        findFirstVisibleFilterInput(settingsMain) ?? findFirstVisibleFilterInput(settingsRoot);
      if (target) {
        target.focus();
        target.select();
      }
      return;
    }
    const activeInput = findFirstVisibleFilterInput(
      mainContentRef.current ?? document.querySelector<HTMLElement>("main.content-area"),
    );
    if (activeInput) {
      activeInput.focus();
      activeInput.select();
      return;
    }
    focusGlobalSearch();
  }, [focusGlobalSearch, session.setupWizardOpen, settingsBlade]);

  const triggerManualLock = useCallback(() => {
    closeContextMenu();
    clearToasts();
    clearAnnouncement();
    setShortcutsOpen(false);
    setCommandPaletteOpen(false);
    setSettingsBlade(null);
    void session.performLock("manual");
  }, [clearToasts, closeContextMenu, session.performLock]);

  const toggleShortcuts = useCallback(() => {
    if (settingsBlade !== null || session.setupWizardOpen) {
      return;
    }
    setCommandPaletteOpen(false);
    setShortcutsOpen((prev) => !prev);
  }, [session.setupWizardOpen, settingsBlade]);

  const toggleCommandPalette = useCallback(() => {
    if (settingsBlade !== null || session.setupWizardOpen) {
      return;
    }
    setShortcutsOpen(false);
    setCommandPaletteOpen((prev) => !prev);
  }, [session.setupWizardOpen, settingsBlade]);

  const toggleSidebarCollapsed = useCallback(() => {
    if (settingsBlade !== null || session.setupWizardOpen) {
      return;
    }
    const next = !sidebarCollapsed;
    setFullSheetFocus(false);
    if (autoCollapseSidebar) {
      setSpreadsheetSidebarOverride(!next);
      return;
    }
    setManualSidebarCollapsed(next);
    writePersistedCollapsed(SIDEBAR_COLLAPSED_STORAGE_KEY, next);
  }, [autoCollapseSidebar, session.setupWizardOpen, settingsBlade, sidebarCollapsed]);

  const setHeaderCollapsed = useCallback((next: boolean) => {
    setFullSheetFocus(false);
    if (autoCollapseHeader) {
      setSpreadsheetHeaderOverride(!next);
      return;
    }
    setManualHeaderCollapsed(next);
    writePersistedCollapsed(HEADER_COLLAPSED_STORAGE_KEY, next);
  }, [autoCollapseHeader]);
  const toggleHeaderCollapsed = useCallback(() => {
    setHeaderCollapsed(!headerCollapsed);
    announcePolite(t(headerCollapsed ? "screen-header-expanded" : "screen-header-collapsed"));
  }, [headerCollapsed, setHeaderCollapsed, t]);
  const screenChrome = useMemo(
    () => ({
      headerCollapsed,
      toggleHeaderCollapsed,
      setHeaderCollapsed,
      manualRefreshVersion,
      maskAmounts,
      onAddAccount: activePeopleCount > 0 && !session.isReadOnlyMismatch ? openAddAccount : undefined,
    }),
    [activePeopleCount, headerCollapsed, toggleHeaderCollapsed, setHeaderCollapsed, manualRefreshVersion, maskAmounts,
      openAddAccount, session.isReadOnlyMismatch],
  );
  const toggleFullSheetFocus = useCallback(() => {
    setFullSheetFocus(!fullSheetFocus);
    announcePolite(t(fullSheetFocus ? "full-sheet-focus-off" : "full-sheet-focus-on"));
  }, [fullSheetFocus, t]);
  const exitFullSheetFocus = useCallback(() => {
    if (!fullSheetFocus) {
      return;
    }
    setFullSheetFocus(false);
    announcePolite(t("full-sheet-focus-off"));
  }, [fullSheetFocus, t]);
  const handleFooterCollapsedChange = useCallback((next: boolean) => {
    setFooterCollapsed(next);
    writePersistedCollapsed(FOOTER_COLLAPSED_STORAGE_KEY, next);
  }, []);
  const canToggleScreenChrome = settingsBlade === null && !session.setupWizardOpen;
  const handlePaletteToggleSidebar = useCallback(() => {
    const nextCollapsed = !sidebarCollapsed;
    toggleSidebarCollapsed();
    const text = nextCollapsed
      ? t("palette-toast-sidebar-collapsed")
      : t("palette-toast-sidebar-expanded");
    announcePolite(text);
    pushToast({
      kind: "info",
      text,
    });
  }, [pushToast, sidebarCollapsed, t, toggleSidebarCollapsed]);

  const toggleSidebarSection = useCallback((groupId: NavGroupId) => {
    setCollapsedSections((prev) => {
      const next: CollapsedNavSections = { ...prev };
      if (next[groupId]) {
        delete next[groupId];
      } else {
        next[groupId] = true;
      }
      writePersistedCollapsedSections(next);
      return next;
    });
  }, []);

  const savedSidebarLayout = session.bookStatus.sidebar_layout;
  const sidebarLayout = useMemo(() => normalizeSidebarLayout(savedSidebarLayout), [savedSidebarLayout]);
  const sidebarGroupByScreen = useMemo(() => {
    const groupByScreen = new Map<string, NavGroupId>();
    let group: NavGroupId = NAV_GROUP_ORDER[0];
    for (const entry of sidebarLayout) {
      const header = sidebarEntryGroup(entry);
      if (header) group = header;
      else groupByScreen.set(entry, group);
    }
    return groupByScreen;
  }, [sidebarLayout]);

  const ensureSectionExpandedForScreen = useCallback((target: ActiveScreen) => {
    const targetGroup = sidebarGroupByScreen.get(target);
    if (!targetGroup) {
      return;
    }
    setCollapsedSections((prev) => {
      if (!prev[targetGroup]) {
        return prev;
      }
      const next: CollapsedNavSections = { ...prev };
      delete next[targetGroup];
      writePersistedCollapsedSections(next);
      return next;
    });
  }, [sidebarGroupByScreen]);

  const prevScreenRef = useRef<ActiveScreen>(session.screen);
  const wasInteractiveUnlockedRef = useRef<boolean>(isInteractiveUnlocked);
  useEffect(() => {
    const wasUnlocked = wasInteractiveUnlockedRef.current;
    wasInteractiveUnlockedRef.current = isInteractiveUnlocked;
    if (prevScreenRef.current !== session.screen) {
      prevScreenRef.current = session.screen;
      ensureSectionExpandedForScreen(session.screen);
      if (
        wasUnlocked &&
        isInteractiveUnlocked &&
        !session.setupWizardOpen &&
        settingsBlade === null
      ) {
        announcePolite(
          t("announce-screen-changed", {
            screen: t(SCREEN_NAV_LABEL_KEY[session.screen]),
          }),
        );
      }
    }
  }, [
    ensureSectionExpandedForScreen,
    isInteractiveUnlocked,
    session.screen,
    session.setupWizardOpen,
    settingsBlade,
    t,
  ]);

  useEffect(() => {
    if (typeof window === "undefined") {
      return;
    }
    const handleViewLayoutReset = () => {
      setManualSidebarCollapsed(false);
      setSpreadsheetSidebarOverride(false);
      setManualHeaderCollapsed(false);
      setSpreadsheetHeaderOverride(false);
      setFullSheetFocus(false);
      setFooterCollapsed(undefined);
      setCollapsedSections({});
    };
    window.addEventListener(VIEW_LAYOUT_RESET_EVENT, handleViewLayoutReset);
    return () => {
      window.removeEventListener(VIEW_LAYOUT_RESET_EVENT, handleViewLayoutReset);
    };
  }, []);

  const handleNavigateScreen = useCallback(
    (target: ActiveScreen) => {
      ensureSectionExpandedForScreen(target);
      session.navigateToScreen(target);
    },
    [ensureSectionExpandedForScreen, session.navigateToScreen],
  );

  const handleErrorReturnHome = useCallback(() => {
    handleNavigateScreen("register");
  }, [handleNavigateScreen]);

  const handleOpenNeedsReview = useCallback(() => {
    handleNavigateScreen("needs-review");
  }, [handleNavigateScreen]);

  const navigateFromShortcut = useCallback(
    (target: ActiveScreen) => {
      if (settingsBlade !== null || session.setupWizardOpen || hiddenNavScreenSet.has(target)) {
        return;
      }
      handleNavigateScreen(target);
    },
    [handleNavigateScreen, hiddenNavScreenSet, session.setupWizardOpen, settingsBlade],
  );

  useGlobalShortcuts({
    enabled: isInteractiveUnlocked,
    onFocusSearch: focusGlobalSearch,
    onFocusScreenFilter: session.setupWizardOpen ? undefined : focusActiveScreenFilter,
    onLockBook: triggerManualLock,
    onRefresh:
      settingsBlade === null && !session.setupWizardOpen ? handleManualRefreshClick : undefined,
    onToggleMaskAmounts: handleToggleMaskAmounts,
    onToggleShortcuts: toggleShortcuts,
    onToggleCommandPalette: toggleCommandPalette,
    onToggleSidebar: toggleSidebarCollapsed,
    onToggleHeader: canToggleScreenChrome ? toggleHeaderCollapsed : undefined,
    onToggleFullSheetFocus: canToggleScreenChrome ? toggleFullSheetFocus : undefined,
    onExitFullSheetFocus:
      canToggleScreenChrome && fullSheetFocus ? exitFullSheetFocus : undefined,
    onNavigateToScreen: navigateFromShortcut,
    hiddenScreens: hiddenNavScreenSet,
  });

  const buildPageContextMenu = useCallback((): readonly ContextMenuEntry[] => {
    const entries: ContextMenuEntry[] = [];
    if (isInteractiveUnlocked && settingsBlade === null && !session.setupWizardOpen) {
      // Group 1: View & Screen actions
      entries.push({
        id: "page-refresh",
        label: t("ctx-refresh"),
        onSelect: handleManualRefreshClick,
      });
      entries.push({
        id: "page-toggle-view-mode",
        label:
          viewMode === "spreadsheet"
            ? t("ctx-switch-boxes")
            : t("ctx-switch-spreadsheet"),
        onSelect: () =>
          handleChangeViewMode(viewMode === "spreadsheet" ? "boxes" : "spreadsheet"),
      });
      if (!session.isMobile) {
        entries.push({
          id: "page-toggle-sidebar",
          label: sidebarCollapsed ? t("ctx-sidebar-expand") : t("ctx-sidebar-collapse"),
          shortcut: formatShortcut("Mod+B"),
          onSelect: toggleSidebarCollapsed,
        });
      }
      entries.push({
        id: "page-toggle-header",
        label: headerCollapsed ? t("ctx-header-expand") : t("ctx-header-collapse"),
        shortcut: formatShortcut("Mod+Shift+H"),
        onSelect: toggleHeaderCollapsed,
      });
      entries.push({
        id: "page-toggle-full-sheet-focus",
        label: fullSheetFocus ? t("ctx-full-sheet-focus-exit") : t("ctx-full-sheet-focus-enter"),
        shortcut: formatShortcut("Mod+Shift+Z"),
        onSelect: toggleFullSheetFocus,
      });
      entries.push({
        id: "page-toggle-mask-amounts",
        label: maskAmounts ? t("ctx-mask-amounts-show") : t("ctx-mask-amounts-hide"),
        shortcut: formatShortcut("Mod+Shift+M"),
        onSelect: handleToggleMaskAmounts,
      });

      // Group 2: Quick Navigation & Creation
      entries.push({ id: "page-div-nav", kind: "divider" });
      entries.push({
        id: "page-command-palette",
        label: t("ctx-command-palette"),
        shortcut: formatShortcut("Mod+J"),
        onSelect: openCommandPalette,
      });
      entries.push({
        id: "page-add-account",
        label: t("ctx-add-account"),
        disabled: session.isReadOnlyMismatch,
        onSelect: openAddAccount,
      });
      entries.push({
        id: "page-shortcuts",
        label: t("ctx-shortcuts"),
        shortcut: "?",
        onSelect: openShortcuts,
      });
      entries.push({
        id: "page-settings",
        label: t("ctx-settings"),
        onSelect: openSettings,
      });

      // Group 3: Session & Security
      entries.push({ id: "page-div-security", kind: "divider" });
      entries.push({
        id: "page-lock-ledger",
        label: t("ctx-lock-ledger"),
        shortcut: formatShortcut("Mod+Shift+L"),
        danger: true,
        onSelect: triggerManualLock,
      });
      return entries;
    }

    if (settingsBlade !== null) {
      entries.push({
        id: "page-back",
        label: session.bookStatus.unlocked ? t("settings-back-to-ledger") : t("settings-back"),
        onSelect: closeSettings,
      });
      if (isInteractiveUnlocked) {
        entries.push({ id: "page-div-settings", kind: "divider" });
        entries.push({
          id: "page-lock-ledger",
          label: t("ctx-lock-ledger"),
          shortcut: formatShortcut("Mod+Shift+L"),
          danger: true,
          onSelect: triggerManualLock,
        });
      }
      return entries;
    }

    if (session.lockCurtain) {
      entries.push({
        id: "page-unlock",
        label: session.isMobile
          ? t("lock-curtain-mobile-unlock-action")
          : t("lock-curtain-unlock-action"),
        onSelect: session.dismissLockCurtain,
      });
      return entries;
    }

    if (isInteractiveUnlocked && session.setupWizardOpen) {
      entries.push({
        id: "page-settings",
        label: t("ctx-settings"),
        onSelect: openSettings,
      });
      entries.push({ id: "page-div-wizard", kind: "divider" });
      entries.push({
        id: "page-lock-ledger",
        label: t("ctx-lock-ledger"),
        shortcut: formatShortcut("Mod+Shift+L"),
        danger: true,
        onSelect: triggerManualLock,
      });
      return entries;
    }

    entries.push({
      id: "page-settings",
      label: t("ctx-settings"),
      onSelect: openSettings,
    });
    return entries;
  }, [
    closeSettings,
    fullSheetFocus,
    handleChangeViewMode,
    handleManualRefreshClick,
    handleToggleMaskAmounts,
    headerCollapsed,
    isInteractiveUnlocked,
    maskAmounts,
    openAddAccount,
    openCommandPalette,
    openSettings,
    openShortcuts,
    session.bookStatus.unlocked,
    session.dismissLockCurtain,
    session.isMobile,
    session.isReadOnlyMismatch,
    session.lockCurtain,
    session.setupWizardOpen,
    settingsBlade,
    sidebarCollapsed,
    t,
    toggleFullSheetFocus,
    toggleHeaderCollapsed,
    toggleSidebarCollapsed,
    triggerManualLock,
    viewMode,
  ]);

  usePageContextMenu(buildPageContextMenu);

  useEffect(() => {
    if (typeof document === "undefined") {
      return;
    }
    const appName = t("app-name");
    if (session.lockCurtain) {
      document.title = `${t("lock-curtain-title")} - ${appName}`;
    } else if (settingsBlade !== null) {
      document.title = `${
        settingsBlade === "about" ? t("nav-about") : t("nav-settings")
      } - ${appName}`;
    } else if (session.bookStatus.disconnected) {
      document.title = `${t("disconnected-title")} - ${appName}`;
    } else if (session.bookStatus.unlocked && session.setupWizardOpen) {
      document.title = `${t("wizard-title")} - ${appName}`;
    } else if (session.bookStatus.unlocked) {
      document.title = `${t(SCREEN_NAV_LABEL_KEY[session.screen])} - ${appName}`;
    } else {
      document.title = appName;
    }
  }, [
    session.bookStatus.disconnected,
    session.bookStatus.unlocked,
    session.lockCurtain,
    session.screen,
    session.setupWizardOpen,
    settingsBlade,
    t,
  ]);

  const nc = session.navCounts;
  const reviewCount = session.isAreaFresh("needs-review")
    ? session.reviewData.rows.length
    : (nc?.review_count ?? session.reviewData.rows.length);
  const agendaCount = session.isAreaFresh("agenda")
    ? session.agendaView.items.length
    : (nc?.agenda_count ?? session.agendaView.items.length);
  const overdueAgendaCount = useMemo(
    () => session.agendaView.items.filter((item) => item.overdue).length,
    [session.agendaView.items],
  );
  const registerCount =
    session.isAreaFresh("accounts") && !session.isRegisterFiltered
      ? session.accountsView.rows.length
      : (nc?.register_count ?? session.accountsView.rows.length);
  const creditCardsCount =
    session.isAreaFresh("credit-cards") && session.cardsStatusFilter === "open"
      ? session.cardsView.rows.length
      : (nc?.credit_cards_count ?? session.cardsView.rows.length);
  const bankAccountsCount =
    session.isAreaFresh("bank-accounts") && session.cashStatusFilter === "open"
      ? session.cashView.rows.length
      : (nc?.bank_accounts_count ?? session.cashView.rows.length);
  const netWorthCount = session.isAreaFresh("net-worth")
    ? session.netWorthOverview.snapshots.length
    : (nc?.net_worth_count ?? session.netWorthOverview.snapshots.length);
  const investmentsCount =
    session.isAreaFresh("investments") && session.investmentsStatusFilter === "open"
      ? session.investmentsView.rows.length
      : (nc?.investments_count ?? session.investmentsView.rows.length);
  const liveRetirementOnlyCount = useMemo(
    () => session.retirementView.rows.filter((r) => r.account.kind === "retirement").length,
    [session.retirementView.rows],
  );
  const retirementCount =
    session.isAreaFresh("retirement") && session.retirementStatusFilter === "open"
      ? liveRetirementOnlyCount
      : (nc?.retirement_count ?? liveRetirementOnlyCount);
  const liveEducationCount = useMemo(
    () =>
      session.retirementView.rows.filter((r) => r.account.kind === "education").length +
      session.educationOverview.courses.length,
    [session.educationOverview.courses.length, session.retirementView.rows],
  );
  const educationCount =
    session.isAreaFresh("education") && session.educationStatusFilter === "open"
      ? liveEducationCount
      : (nc?.education_count ?? liveEducationCount);
  const benefitsCount = session.isAreaFresh("benefits")
    ? session.benefits.length
    : (nc?.benefits_count ?? session.benefits.length);
  const assetsPropertyCount =
    session.isAreaFresh("assets-property") &&
    session.loansStatusFilter === "open" &&
    session.propertiesStatusFilter === "open"
      ? session.loansView.rows.length + session.propertiesView.rows.length + session.vehicles.length
      : (nc?.assets_property_count ??
        session.loansView.rows.length +
          session.propertiesView.rows.length +
          session.vehicles.length);
  const insuranceCount = session.isAreaFresh("insurance")
    ? session.policies.length
    : (nc?.insurance_count ?? session.policies.length);
  const liveBudgetCount = useMemo(() => {
    const linked = new Set<number>();
    for (const line of session.budgetView.lines) {
      if (line.linked_service_id != null) {
        linked.add(line.linked_service_id);
      }
    }
    const unlinkedServices = session.budgetView.services.filter((s) => !linked.has(s.id)).length;
    return session.budgetView.lines.length + unlinkedServices;
  }, [session.budgetView.lines, session.budgetView.services]);
  const budgetCount = session.isAreaFresh("budget")
    ? liveBudgetCount
    : (nc?.budget_count ?? liveBudgetCount);
  const contributionsCount = session.isAreaFresh("contributions")
    ? session.contributionsOverview.entries.length
    : (nc?.contributions_count ?? session.contributionsOverview.entries.length);
  const taxCount = session.isAreaFresh("tax")
    ? session.taxYears.length
    : (nc?.tax_count ?? session.taxYears.length);
  const loyaltyCount = session.isAreaFresh("loyalty")
    ? session.loyaltyPrograms.length
    : (nc?.loyalty_count ?? session.loyaltyPrograms.length);
  const identityCount = session.isAreaFresh("identity")
    ? session.identityDocuments.length + session.latestCreditScores.length
    : (nc?.identity_count ?? session.identityDocuments.length + session.latestCreditScores.length);

  const navItems = useMemo(
    () =>
      buildNavItems({
        reviewCount,
        agendaCount,
        registerCount,
        creditCardsCount,
        bankAccountsCount,
        netWorthCount,
        investmentsCount,
        retirementCount,
        educationCount,
        benefitsCount,
        assetsPropertyCount,
        insuranceCount,
        budgetCount,
        contributionsCount,
        taxCount,
        loyaltyCount,
        identityCount,
      }),
    [
      reviewCount,
      agendaCount,
      registerCount,
      creditCardsCount,
      bankAccountsCount,
      netWorthCount,
      investmentsCount,
      retirementCount,
      educationCount,
      benefitsCount,
      assetsPropertyCount,
      insuranceCount,
      budgetCount,
      contributionsCount,
      taxCount,
      loyaltyCount,
      identityCount,
    ],
  );

  const navSections = useMemo(() => {
    const visibleItems = new Map<string, NavItem>(
      navItems.filter((item) => !hiddenNavScreenSet.has(item.id)).map((item) => [item.id, item]),
    );
    const sections: { id: NavGroupId; items: NavItem[] }[] = [];
    for (const entry of sidebarLayout) {
      const group = sidebarEntryGroup(entry);
      if (group) {
        sections.push({ id: group, items: [] });
      } else {
        const item = visibleItems.get(entry);
        if (item) sections.at(-1)?.items.push(item);
      }
    }
    return sections.filter((section) => section.items.length > 0);
  }, [hiddenNavScreenSet, navItems, sidebarLayout]);

  const selectedRowAttachmentCount = useMemo(() => {
    if (!session.selectedRow) {
      return 0;
    }
    const targetId = session.selectedRow.id;
    let count = 0;
    for (const att of session.accountAttachmentsMeta) {
      if (att.record_table === "account" && att.record_id === targetId) {
        count += 1;
      }
    }
    return count;
  }, [session.accountAttachmentsMeta, session.selectedRow]);

  const paletteAccounts = useMemo<AccountRowDto[]>(() => {
    const byId = new Map<number, AccountRowDto>();
    const add = (row: AccountRowDto) => {
      const existing = byId.get(row.id);
      if (!existing || row.version > existing.version) {
        byId.set(row.id, row);
      }
    };
    for (const row of session.accountsView.rows) add(row);
    for (const row of session.reviewData.rows) add(row);
    for (const row of session.cardsView.rows) add(row.account);
    for (const row of session.cashView.rows) add(row.account);
    for (const row of session.investmentsView.rows) add(row.account);
    for (const row of session.retirementView.rows) add(row.account);
    for (const row of session.loansView.rows) add(row.account);
    return Array.from(byId.values());
  }, [
    session.accountsView.rows,
    session.reviewData.rows,
    session.cardsView.rows,
    session.cashView.rows,
    session.investmentsView.rows,
    session.retirementView.rows,
    session.loansView.rows,
  ]);

  const activeNavigableRows = useMemo<AccountRowDto[]>(() => {
    switch (session.screen) {
      case "needs-review":
        return session.reviewData.rows;
      case "credit-cards":
        return session.cardsView.rows.map((r) => r.account);
      case "bank-accounts":
        return session.cashView.rows.map((r) => r.account);
      case "investments":
        return session.investmentsView.rows.map((r) => r.account);
      case "retirement":
        return session.retirementView.rows
          .filter((r) => r.account.kind === "retirement")
          .map((r) => r.account);
      case "education":
        return session.retirementView.rows
          .filter((r) => r.account.kind === "education")
          .map((r) => r.account);
      case "assets-property":
        return session.loansView.rows.map((r) => r.account);
      default:
        return filterRegisterRowsByKindGroup(session.accountsView.rows, session.registerTab);
    }
  }, [
    session.screen,
    session.reviewData.rows,
    session.cardsView.rows,
    session.cashView.rows,
    session.investmentsView.rows,
    session.retirementView.rows,
    session.loansView.rows,
    session.accountsView.rows,
    session.registerTab,
  ]);

  const drawerNavIndex = useMemo(() => {
    if (!session.selectedRow) {
      return -1;
    }
    return activeNavigableRows.findIndex((r) => r.id === session.selectedRow!.id);
  }, [activeNavigableRows, session.selectedRow]);

  const drawerNavPosition = useMemo(
    () =>
      drawerNavIndex >= 0 && activeNavigableRows.length > 1
        ? { index: drawerNavIndex, total: activeNavigableRows.length }
        : null,
    [activeNavigableRows.length, drawerNavIndex],
  );

  const handleDrawerNavigatePrev = useCallback(() => {
    if (drawerNavIndex > 0) {
      const prevRow = activeNavigableRows[drawerNavIndex - 1];
      if (prevRow) {
        session.handleSelectRow(prevRow);
      }
    }
  }, [activeNavigableRows, drawerNavIndex, session.handleSelectRow]);

  const handleDrawerNavigateNext = useCallback(() => {
    if (drawerNavIndex >= 0 && drawerNavIndex < activeNavigableRows.length - 1) {
      const nextRow = activeNavigableRows[drawerNavIndex + 1];
      if (nextRow) {
        session.handleSelectRow(nextRow);
      }
    }
  }, [activeNavigableRows, drawerNavIndex, session.handleSelectRow]);

  const handleInspectAccount = useCallback(
    (accountId: number) => {
      const existing = paletteAccounts.find((row) => row.id === accountId);
      if (existing) {
        session.handleSelectRow(existing);
        return;
      }
      session.handleSearchHitSelect({
        table: "account",
        record_id: accountId,
        field: "name",
        label: "",
      });
    },
    [paletteAccounts, session.handleSelectRow, session.handleSearchHitSelect],
  );

  const rootViewKey = session.lockCurtain
    ? "lock-curtain"
    : settingsBlade !== null
      ? `settings:${settingsBlade}`
      : session.bookStatus.disconnected
        ? "disconnected"
        : !session.bookStatus.unlocked
          ? "unlock"
          : `workspace:${session.screen}`;
  const prevRootViewKeyRef = useRef(rootViewKey);
  useLayoutEffect(() => {
    if (prevRootViewKeyRef.current !== rootViewKey) {
      prevRootViewKeyRef.current = rootViewKey;
      dismissConfirmDialog();
    }
  }, [rootViewKey]);

  const maskAmountsMode = settings.mask_amounts_mode ?? "hover_peek";
  const prevPrivacyKeyRef = useRef(`${maskAmounts}:${maskAmountsMode}`);
  const prevMaskAmountsRef = useRef(maskAmounts);
  useLayoutEffect(() => {
    const nextKey = `${maskAmounts}:${maskAmountsMode}`;
    if (prevPrivacyKeyRef.current !== nextKey) {
      prevPrivacyKeyRef.current = nextKey;
      closeContextMenu();
    }
    if (!prevMaskAmountsRef.current && maskAmounts) {
      clearToasts();
    }
    prevMaskAmountsRef.current = maskAmounts;
  }, [clearToasts, closeContextMenu, maskAmounts, maskAmountsMode]);

  const toastsBlocked = Boolean(session.lockCurtain) || (!session.bookStatus.unlocked && settingsBlade === null);
  useLayoutEffect(() => {
    setToastLocked(toastsBlocked);
  }, [setToastLocked, toastsBlocked]);

  const wrapWithConfirmProvider = (content: ReactNode) => (
    <ConfirmDialogProvider
      confirmBeforeDelete={settings.confirm_before_delete !== false}
      lockEpoch={session.lockEpoch}
    >
      {content}
    </ConfirmDialogProvider>
  );

  if (session.lockCurtain) {
    return wrapWithConfirmProvider(
      <LockCurtain
        reason={session.lockCurtain.reason}
        idleMinutes={session.bookStatus.idle_minutes ?? 5}
        isMobile={session.isMobile}
        onProceedToUnlock={session.dismissLockCurtain}
      />,
    );
  }

  // Dedicated Settings page (both locked and unlocked) hides the main left sidebar
  // and returns to the exact previous screen on Back.
  if (settingsBlade !== null) {
    const isUnlockedSettings =
      session.bookStatus.unlocked && !session.bookStatus.disconnected;
    return wrapWithConfirmProvider(
      <>
        <SettingsPage
          client={client}
          settings={settings}
          onUpdateSettings={onUpdateSettings}
          unlocked={isUnlockedSettings}
          initialBlade={settingsBlade}
          onBack={closeSettings}
          bookStatus={session.bookStatus}
          bookMode={session.bookMode}
          today={session.today}
          reportingCurrency={session.reportingCurrency}
          isReadOnlyMismatch={session.isReadOnlyMismatch}
          lockEpoch={session.lockEpoch}
          sessionGenRef={session.sessionGenRef}
          exportableRegisters={session.exportableRegisters}
          currencies={session.currencies}
          people={session.people}
          accounts={paletteAccounts}
          agendaSettings={session.agendaView.settings}
          onEnsureBackupDataLoaded={session.refreshBackupExport}
          onEnsureAgendaLoaded={session.refreshAgenda}
          onBookSettingsUpdated={session.applyBookSettingsSummary}
          onAgendaSettingsUpdated={session.handleAgendaDataUpdated}
          onPeopleUpdated={session.handleCoreEntityCreated}
          onLockBook={triggerManualLock}
          onLaunchSetupWizard={handleLaunchWizardFromSettings}
          onLockedError={session.handleLockedError}
          onOpenShortcuts={openShortcuts}
        />
        {shortcutsOpen && (
          <ShortcutsModal
            open={shortcutsOpen}
            lockEpoch={session.lockEpoch}
            onClose={closeShortcuts}
          />
        )}
      </>,
    );
  }

  if (session.bookStatus.disconnected) {
    return wrapWithConfirmProvider(
      <DisconnectedScreen
        hostUrl={session.bookStatus.host_url ?? session.lastHostUrl}
        onOpenSettings={openSettings}
        onRetry={session.handleRetryDisconnected}
        onChangeHost={session.handleChangeHost}
      />,
    );
  }

  if (!session.bookStatus.unlocked) {
    return wrapWithConfirmProvider(
      <UnlockScreen
        client={client}
        lockEpoch={session.lockEpoch}
        initialMode={session.bookStatus.mode}
        initialPath={session.lastPath}
        initialHostUrl={session.bookStatus.host_url ?? session.lastHostUrl}
        isMobile={session.isMobile}
        keychainHasToken={Boolean(session.bookStatus.keychain_has_token)}
        settings={settings}
        onUpdateSettings={onUpdateSettings}
        onRemoveRecentBook={handleRemoveRecentBook}
        onRemoveRecentHostedBook={handleRemoveRecentHostedBook}
        onOpenSettings={openSettings}
        onKeychainCleared={session.handleKeychainCleared}
        onUnlocked={handleBookUnlocked}
      />,
    );
  }

  const {
    screen,
    schemaMismatch,
    isReadOnlyMismatch,
    reportingCurrency,
    reportingScale,
    today,
    isMobile,
    bookMode,
    lockEpoch,
    sessionGenRef,
    selectedRow,
  } = session;

  if (session.setupWizardOpen) {
    return (
      <div
        className="wizard-app-frame"
        data-mode={bookMode}
        data-mobile={isMobile ? "true" : "false"}
      >
        <header className="auth-topbar">
          <div className="brand-lockup">
            <img
              src={caishenIconUrl}
              alt=""
              aria-hidden="true"
              width={28}
              height={28}
              className="brand-emblem"
            />
            <div className="brand-copy">
              <h1 className="brand-title">{t("app-name")}</h1>
              <div className="brand-tagline">{t("app-tagline")}</div>
            </div>
          </div>
          <div className="topbar-actions">
            <QuickAppearanceBar onOpenFullSettings={openSettings} />
            <button
              type="button"
              className="btn-danger btn-sm"
              onClick={triggerManualLock}
            >
              {t("nav-lock")}
            </button>
          </div>
        </header>
        <SetupWizard
          client={client}
          people={session.people}
          subtypes={session.subtypes}
          currencies={session.currencies}
          defaultCurrency={reportingCurrency}
          today={today}
          onEntityAdded={session.handleCoreEntityCreated}
          onFinish={session.finishSetupWizard}
          onLockedError={session.handleLockedError}
        />
      </div>
    );
  }

  const shouldGateForMissingPerson =
    session.coreLoaded &&
    activePeopleCount === 0 &&
    PERSON_REQUIRED_SCREENS.has(screen);

  const effectiveSidebarCollapsed = !isMobile && sidebarCollapsed;
  const isHostedBook = bookMode === "hosted";
  const bookContextLabel = isHostedBook
    ? t("topbar-book-hosted")
    : (extractBookFolderName(session.bookStatus.path) ?? t("topbar-book-local"));
  const bookContextTitle = isHostedBook
    ? (session.bookStatus.host_url ?? t("topbar-book-hosted"))
    : (session.bookStatus.path ?? t("topbar-book-local"));
  const canQuickAddAccount = !isReadOnlyMismatch && activePeopleCount > 0;
  const effectiveIdleMinutes = session.bookStatus.idle_minutes ?? 5;
  const isAutoLockOff = effectiveIdleMinutes <= 0;
  const autoLockLabel = isAutoLockOff
    ? t("topbar-autolock-off")
    : effectiveIdleMinutes < 60
      ? t("topbar-autolock-minutes", { minutes: effectiveIdleMinutes })
      : effectiveIdleMinutes % 60 === 0
        ? t("topbar-autolock-hours", { hours: Math.floor(effectiveIdleMinutes / 60) })
        : t("topbar-autolock-hours-minutes", {
            hours: Math.floor(effectiveIdleMinutes / 60),
            minutes: effectiveIdleMinutes % 60,
          });
  const autoLockTooltip = isAutoLockOff
    ? t("topbar-autolock-tooltip-off")
    : t("topbar-autolock-tooltip-on", { minutes: effectiveIdleMinutes });

  return wrapWithConfirmProvider(
    <LedgerReadOnlyContext.Provider value={isReadOnlyMismatch}>
    <div
      className={[
        "app-shell",
        isMobile ? "app-shell--mobile" : "",
        effectiveSidebarCollapsed ? "app-shell--sidebar-collapsed" : "",
      ]
        .filter(Boolean)
        .join(" ")}
      data-mode={bookMode}
      data-mobile={isMobile ? "true" : "false"}
      data-sidebar-collapsed={effectiveSidebarCollapsed ? "true" : "false"}
    >
      <nav
        className="skip-links"
        aria-label={t("skip-links-aria")}
        data-testid="skip-links"
      >
        <a
          href="#main-content"
          className="skip-link"
          data-testid="skip-link-main"
          onClick={handleSkipToMain}
        >
          {t("skip-to-main")}
        </a>
        <a
          href="#global-search-input"
          className="skip-link"
          data-testid="skip-link-search"
          onClick={handleSkipToSearch}
        >
          {t("skip-to-search")}
        </a>
        <a
          href="#primary-nav"
          className="skip-link"
          data-testid="skip-link-nav"
          onClick={handleSkipToNav}
        >
          {t("skip-to-nav")}
        </a>
      </nav>

      <aside
        className="sidebar"
        data-testid="main-sidebar"
        data-sidebar-collapsed={effectiveSidebarCollapsed ? "true" : "false"}
      >
        <div className="brand-block">
          <div className="brand-lockup">
            <img
              src={caishenIconUrl}
              alt=""
              aria-hidden="true"
              width={28}
              height={28}
              className="brand-emblem"
            />
            <div className={effectiveSidebarCollapsed ? "brand-copy sr-only" : "brand-copy"}>
              <h1 className="brand-title">{t("app-name")}</h1>
              <p className="brand-tagline">{t("app-tagline")}</p>
            </div>
          </div>
          {!isMobile && (
            <button
              type="button"
              className="sidebar-collapse-btn"
              data-testid="sidebar-collapse-btn"
              aria-keyshortcuts="Control+B"
              aria-expanded={!effectiveSidebarCollapsed}
              aria-label={
                effectiveSidebarCollapsed ? t("nav-sidebar-expand") : t("nav-sidebar-collapse")
              }
              title={
                effectiveSidebarCollapsed ? t("nav-sidebar-expand") : t("nav-sidebar-collapse")
              }
              onClick={toggleSidebarCollapsed}
            >
              <SidebarToggleIcon collapsed={effectiveSidebarCollapsed} />
            </button>
          )}
        </div>

        {!isMobile && (
          <nav
            id="primary-nav"
            tabIndex={-1}
            ref={primaryNavRef}
            className="nav-list"
            aria-label={t("mobile-nav-label")}
          >
            {navSections.map((section, sectionIdx) => {
              const sectionLabel = t(NAV_GROUP_LABEL_KEY[section.id]);
              const isSectionCollapsed =
                !effectiveSidebarCollapsed && Boolean(collapsedSections[section.id]);
              const sectionCount = section.items.reduce((sum, item) => sum + (item.count ?? 0), 0);
              const sectionToggleAria = t(
                isSectionCollapsed ? "nav-section-expand-aria" : "nav-section-collapse-aria",
                { section: sectionLabel },
              );
              return (
                <Fragment key={section.id}>
                  {effectiveSidebarCollapsed ? (
                    sectionIdx > 0 ? (
                      <div
                        className="nav-group-divider"
                        role="separator"
                        aria-hidden="true"
                        data-testid={`nav-group-divider-${section.id}`}
                      />
                    ) : null
                  ) : (
                    <div
                      className={`nav-group-header${sectionIdx === 0 ? " nav-group-header--first" : ""}`}
                      data-testid={`nav-group-header-${section.id}`}
                    >
                      <button
                        type="button"
                        className="nav-section-toggle"
                        aria-expanded={!isSectionCollapsed}
                        aria-label={sectionToggleAria}
                        title={sectionToggleAria}
                        data-testid={`nav-section-toggle-${section.id}`}
                        onClick={() => toggleSidebarSection(section.id)}
                      >
                        <span className="nav-section-toggle-label">{sectionLabel}</span>
                        {isSectionCollapsed && showSidebarCounts && sectionCount > 0 && (
                          <span
                            className="nav-section-collapsed-count"
                            data-testid={`nav-section-collapsed-count-${section.id}`}
                          >
                            {formatInt(sectionCount)}
                          </span>
                        )}
                        <svg
                          className={`nav-section-chevron${
                            isSectionCollapsed ? " nav-section-chevron--collapsed" : ""
                          }`}
                          width="12"
                          height="12"
                          viewBox="0 0 12 12"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="1.6"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          aria-hidden="true"
                        >
                          <polyline points="3 4.5 6 7.5 9 4.5" />
                        </svg>
                      </button>
                    </div>
                  )}
                  {!isSectionCollapsed &&
                    section.items.map((item) => {
                      const label = t(item.labelKey);
                      const countText =
                        showSidebarCounts && item.count !== undefined
                          ? formatInt(item.count)
                          : null;
                      const hasCount = countText !== null;
                      const collapsedLabel = countText !== null ? `${label} (${countText})` : label;
                      const altDigit = ALT_DIGIT_BY_SCREEN[item.id];
                      const altHint = altDigit ? ` (Alt+${altDigit})` : "";
                      const itemTitle = effectiveSidebarCollapsed
                        ? `${collapsedLabel}${altHint}`
                        : altDigit
                          ? `${label}${altHint}`
                          : undefined;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          className="nav-item"
                          aria-current={screen === item.id ? "page" : undefined}
                          aria-keyshortcuts={altDigit ? `Alt+${altDigit}` : undefined}
                          aria-label={effectiveSidebarCollapsed ? collapsedLabel : undefined}
                          title={itemTitle}
                          onClick={() => handleNavigateScreen(item.id)}
                        >
                          <NavScreenIcon screen={item.icon} />
                          <span
                            className={
                              effectiveSidebarCollapsed ? "nav-item-label sr-only" : "nav-item-label"
                            }
                          >
                            {label}
                          </span>
                          {hasCount && (
                            <span
                              className={`nav-count-pill${
                                item.count === 0 ? " nav-count-pill--zero" : ""
                              }`}
                              data-testid={`nav-count-${item.id}`}
                            >
                              {countText}
                            </span>
                          )}
                        </button>
                      );
                    })}
                </Fragment>
              );
            })}
          </nav>
        )}

        <div className="sidebar-section">
          {!isMobile && !isReadOnlyMismatch && (
            <button
              type="button"
              className="sidebar-action-btn"
              title={t("nav-customize")}
              aria-label={t("nav-customize")}
              onClick={() => setSidebarEditorEpoch(lockEpoch)}
            >
              <ReorderIcon />
              <span className={effectiveSidebarCollapsed ? "sr-only" : undefined}>
                {t("nav-customize")}
              </span>
            </button>
          )}
          <button
            type="button"
            className="sidebar-action-btn"
            disabled={isReadOnlyMismatch}
            aria-label={effectiveSidebarCollapsed || isMobile ? t("nav-add-person") : undefined}
            title={effectiveSidebarCollapsed || isMobile ? t("nav-add-person") : undefined}
            onClick={openAddPerson}
          >
            <SidebarActionIcon kind="add-person" />
            <span className={effectiveSidebarCollapsed || isMobile ? "sr-only" : undefined}>
              {t("nav-add-person")}
            </span>
          </button>
          <button
            type="button"
            className="sidebar-action-btn"
            disabled={isReadOnlyMismatch}
            aria-label={effectiveSidebarCollapsed || isMobile ? t("nav-add-account") : undefined}
            title={effectiveSidebarCollapsed || isMobile ? t("nav-add-account") : undefined}
            onClick={openAddAccount}
          >
            <SidebarActionIcon kind="add-account" />
            <span className={effectiveSidebarCollapsed || isMobile ? "sr-only" : undefined}>
              {t("nav-add-account")}
            </span>
          </button>
        </div>

        <div className="sidebar-footer">
          <button
            type="button"
            className="btn-danger sidebar-action-btn"
            aria-label={effectiveSidebarCollapsed || isMobile ? t("nav-lock") : undefined}
            title={effectiveSidebarCollapsed || isMobile ? t("nav-lock") : undefined}
            onClick={triggerManualLock}
          >
            <SidebarActionIcon kind="lock" />
            <span className={effectiveSidebarCollapsed || isMobile ? "sr-only" : undefined}>
              {t("nav-lock")}
            </span>
          </button>
        </div>
      </aside>

      <GlobalPersonFilterProvider
        selectedPersonId={globalPersonId}
        setSelectedPersonId={setGlobalPersonId}
        screenKey={`${screen}:${lockEpoch}`}
      >
      <div className="main-pane">
        <header className="topbar" ref={topbarRef}>
          <SearchBar
            client={client}
            lockEpoch={lockEpoch}
            inputId="global-search-input"
            onSelectHit={session.handleSearchHitSelect}
            onInspectAccount={handleInspectAccount}
            onLockedError={session.handleLockedError}
          />
          {isInteractiveUnlocked && (
            <GlobalPersonFilter
              people={session.people}
              onManage={() => openSettingsBlade("people")}
              lockEpoch={lockEpoch}
              ignoredPersonIds={ignoredPersonIds}
              onChangeIgnoredPersonIds={screen === "backup-export" ? undefined : changeIgnoredPersonIds}
            />
          )}
          <div className="topbar-actions">
            {fullSheetFocus && canToggleScreenChrome && (
              <button
                type="button"
                className="btn-sm btn-subtle"
                data-testid="topbar-exit-focus-btn"
                aria-label={t("full-sheet-focus-exit-aria", {
                  shortcut: `Esc / ${formatShortcut("Mod+Shift+Z")}`,
                })}
                title={t("full-sheet-focus-exit-aria", {
                  shortcut: `Esc / ${formatShortcut("Mod+Shift+Z")}`,
                })}
                onClick={exitFullSheetFocus}
              >
                {t("full-sheet-focus-exit")}
              </button>
            )}
            <button
              type="button"
              className={[
                "topbar-book-pill",
                isHostedBook ? "topbar-book-pill--hosted" : "",
                isAutoLockOff ? "topbar-book-pill--autolock-off" : "",
              ].filter(Boolean).join(" ")}
              data-testid="topbar-book-context"
              title={`${bookContextTitle} · ${autoLockTooltip}`}
              aria-label={t("topbar-book-context-aria", {
                name: bookContextLabel,
                autoLock: autoLockLabel,
              })}
              onClick={openLedgerSecuritySettings}
            >
              <span className="topbar-book-pill-dot" aria-hidden="true" />
              <span className="topbar-book-pill-label">{bookContextLabel}</span>
              <span aria-hidden="true">·</span>
              <span className="topbar-book-pill-autolock">{autoLockLabel}</span>
            </button>
            <QuickAppearanceBar
              maskAmounts={maskAmounts}
              onToggleMaskAmounts={handleToggleMaskAmounts}
              onOpenFullSettings={openSettings}
              leadingAction={session.bookStatus.mode === "hosted" && (
                <button
                  type="button"
                  className="utility-standalone-btn"
                  onClick={handleManualRefreshClick}
                >
                  <svg
                    className="utility-icon"
                    width="14"
                    height="14"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <path d="M21 12a9 9 0 1 1-2.64-6.36" />
                    <polyline points="21 3 21 9 15 9" />
                  </svg>
                  <span>{t("nav-refresh")}</span>
                </button>
              )}
            />
          </div>
        </header>

        <ScreenChromeProvider value={screenChrome}>
        <main id="main-content" tabIndex={-1} className="content-area" ref={mainContentRef}>
          {schemaMismatch && (
            <StatusBanner
              banner={{
                kind: "error",
                text:
                  schemaMismatch.upgrade_side === "client"
                    ? t("schema-mismatch-banner-client", {
                        clientVersion: schemaMismatch.client_version,
                        bookVersion: schemaMismatch.book_version,
                      })
                    : t("schema-mismatch-banner-server", {
                        clientVersion: schemaMismatch.client_version,
                        bookVersion: schemaMismatch.book_version,
                      }),
              }}
              role="alert"
              testId="schema-mismatch-banner"
            />
          )}

          <StatusBanner
            banner={session.globalError ? { kind: "error", text: session.globalError } : null}
            onDismiss={session.clearGlobalError}
            role="alert"
          />

          <SearchTargetContext.Provider value={session.searchTarget}>
          <ScreenErrorBoundary
            key={`${session.searchNavigationId}:${isReadOnlyMismatch}`}
            resetKey={`${screen}:${lockEpoch}`}
            onRetry={handleManualRefreshClick}
            onReturnHome={handleErrorReturnHome}
          >
            {!session.coreLoaded && !session.globalError ? (
              <ScreenLoadingSkeleton
                variant="table"
                testId="app-loading-skeleton"
              />
            ) : shouldGateForMissingPerson ? (
              <PersonRequiredGate
                screenTitle={t(SCREEN_NAV_LABEL_KEY[screen])}
                readOnly={isReadOnlyMismatch}
                onAddPerson={openAddPerson}
                client={client}
                onPersonCreated={handleCoreCreated}
                onLockedError={session.handleLockedError}
                lockEpoch={lockEpoch}
              />
            ) : !session.isScreenLoaded(screen) && !session.globalError ? (
              <ScreenLoadingSkeleton
                variant={viewMode === "spreadsheet" ? "table" : "cards"}
                testId="app-loading-skeleton"
              />
            ) : screen === "needs-review" ? (
              <NeedsReviewScreen
                client={client}
                data={scopedReview}
                people={session.people}
                reportingCurrency={reportingCurrency}
                reportingScale={reportingScale}
                viewMode={viewMode}
                onChangeViewMode={handleChangeViewMode}
                maskAmounts={maskAmounts}
                enterAdvancesRow={enterAdvancesRow}
                readOnly={isReadOnlyMismatch}
                confirmBeforeDelete={confirmBeforeDelete}
                lockEpoch={lockEpoch}
                manualRefreshVersion={manualRefreshVersion}
                onDataUpdated={session.handleActiveScreenMutation}
                onLockedError={session.handleLockedError}
                onSelectRow={session.handleSelectRow}
                onAddPerson={openAddPerson}
              />
            ) : screen === "agenda" ? (
              <AgendaScreen
                client={client}
                view={scopedAgenda}
                people={session.people}
                signupBonuses={scopedSignupBonuses}
                lastNotificationSync={session.lastNotificationSync}
                onNotificationSynced={session.setLastNotificationSync}
                viewMode={viewMode}
                onChangeViewMode={handleChangeViewMode}
                maskAmounts={maskAmounts}
                lockEpoch={lockEpoch}
                reportingCurrency={reportingCurrency}
                reportingScale={reportingScale}
                onNavigateToScreen={session.navigateToScreen}
                onAddPerson={openAddPerson}
                onDataUpdated={session.handleAgendaDataUpdated}
                onLockedError={session.handleLockedError}
              />
            ) : screen === "net-worth" ? (
              <NetWorthScreen
                client={client}
                overview={session.netWorthOverview}
                accounts={session.accountsView.rows}
                people={session.people}
                filter={session.netWorthFilter}
                onFilterChange={session.setNetWorthFilter}
                viewMode={viewMode}
                onChangeViewMode={handleChangeViewMode}
                maskAmounts={maskAmounts}
                confirmBeforeDelete={confirmBeforeDelete}
                reportingCurrency={reportingCurrency}
                reportingScale={reportingScale}
                lockEpoch={lockEpoch}
                onNavigateToScreen={session.navigateToScreen}
                onDataUpdated={session.handleActiveScreenMutation}
                onLockedError={session.handleLockedError}
              />
            ) : screen === "credit-cards" ? (
              <CardsCashExtrasScreen
                client={client}
                mode="cards"
                cardsView={scopedCards}
                cashView={scopedCash}
                allAccounts={session.accountsView.rows}
                signupBonuses={scopedSignupBonuses}
                people={session.people}
                cardsStatusFilter={session.cardsStatusFilter}
                onCardsStatusFilterChange={session.setCardsStatusFilter}
                cashStatusFilter={session.cashStatusFilter}
                onCashStatusFilterChange={session.setCashStatusFilter}
                viewMode={viewMode}
                onChangeViewMode={handleChangeViewMode}
                maskAmounts={maskAmounts}
                enterAdvancesRow={enterAdvancesRow}
                showZeroBalances={showZeroBalances || session.searchTarget?.table === "signup_bonus"}
                onToggleShowZeroBalances={handleToggleShowZeroBalances}
                readOnly={isReadOnlyMismatch}
                today={today}
                lockEpoch={lockEpoch}
                reportingCurrency={reportingCurrency}
                reportingScale={reportingScale}
                onDataUpdated={session.handleActiveScreenMutation}
                onLockedError={session.handleLockedError}
                onSelectRow={session.handleSelectRow}
              />
            ) : screen === "bank-accounts" ? (
              <CardsCashExtrasScreen
                client={client}
                mode="cash"
                cardsView={scopedCards}
                cashView={scopedCash}
                allAccounts={session.accountsView.rows}
                signupBonuses={scopedSignupBonuses}
                people={session.people}
                cardsStatusFilter={session.cardsStatusFilter}
                onCardsStatusFilterChange={session.setCardsStatusFilter}
                cashStatusFilter={session.cashStatusFilter}
                onCashStatusFilterChange={session.setCashStatusFilter}
                viewMode={viewMode}
                onChangeViewMode={handleChangeViewMode}
                maskAmounts={maskAmounts}
                enterAdvancesRow={enterAdvancesRow}
                showZeroBalances={showZeroBalances}
                onToggleShowZeroBalances={handleToggleShowZeroBalances}
                readOnly={isReadOnlyMismatch}
                today={today}
                lockEpoch={lockEpoch}
                reportingCurrency={reportingCurrency}
                reportingScale={reportingScale}
                onDataUpdated={session.handleActiveScreenMutation}
                onLockedError={session.handleLockedError}
                onSelectRow={session.handleSelectRow}
              />
            ) : screen === "investments" ? (
              <InvestmentsQuotesScreen
                client={client}
                view={scopedInvestments}
                people={session.people}
                currencies={session.currencies}
                quotes={session.quotes}
                signupBonuses={scopedSignupBonuses}
                statusFilter={session.investmentsStatusFilter}
                onStatusFilterChange={session.setInvestmentsStatusFilter}
                viewMode={viewMode}
                onChangeViewMode={handleChangeViewMode}
                maskAmounts={maskAmounts}
                enterAdvancesRow={enterAdvancesRow}
                showZeroBalances={showZeroBalances}
                onToggleShowZeroBalances={handleToggleShowZeroBalances}
                confirmBeforeDelete={confirmBeforeDelete}
                readOnly={isReadOnlyMismatch}
                today={today}
                lockEpoch={lockEpoch}
                reportingCurrency={reportingCurrency}
                reportingScale={reportingScale}
                onDataUpdated={session.handleActiveScreenMutation}
                onLockedError={session.handleLockedError}
                onSelectRow={session.handleSelectRow}
              />
            ) : screen === "retirement" ? (
              <RetirementEducationScreen
                client={client}
                view={scopedRetirement}
                people={session.people}
                allAccounts={session.accountsView.rows}
                subtypes={session.subtypes}
                signupBonuses={scopedSignupBonuses}
                statusFilter={session.retirementStatusFilter}
                onStatusFilterChange={session.setRetirementStatusFilter}
                viewMode={viewMode}
                onChangeViewMode={handleChangeViewMode}
                maskAmounts={maskAmounts}
                enterAdvancesRow={enterAdvancesRow}
                showZeroBalances={showZeroBalances}
                onToggleShowZeroBalances={handleToggleShowZeroBalances}
                today={today}
                lockEpoch={lockEpoch}
                reportingCurrency={reportingCurrency}
                reportingScale={reportingScale}
                onDataUpdated={session.handleActiveScreenMutation}
                onLockedError={session.handleLockedError}
                onSelectRow={session.handleSelectRow}
              />
            ) : screen === "education" ? (
              <EducationScreen
                client={client}
                view={scopedRetirement}
                people={session.people}
                allAccounts={session.accountsView.rows}
                educationOverview={scopedEducation}
                signupBonuses={scopedSignupBonuses}
                statusFilter={session.educationStatusFilter}
                onStatusFilterChange={session.setEducationStatusFilter}
                viewMode={viewMode}
                onChangeViewMode={handleChangeViewMode}
                maskAmounts={maskAmounts}
                enterAdvancesRow={enterAdvancesRow}
                showZeroBalances={showZeroBalances}
                onToggleShowZeroBalances={handleToggleShowZeroBalances}
                confirmBeforeDelete={confirmBeforeDelete}
                readOnly={isReadOnlyMismatch}
                today={today}
                lockEpoch={lockEpoch}
                reportingCurrency={reportingCurrency}
                reportingScale={reportingScale}
                onDataUpdated={session.handleActiveScreenMutation}
                onLockedError={session.handleLockedError}
                onSelectRow={session.handleSelectRow}
              />
            ) : screen === "benefits" ? (
              <BenefitsScreen
                client={client}
                benefits={scopedBenefits}
                people={session.people}
                viewMode={viewMode}
                onChangeViewMode={handleChangeViewMode}
                confirmBeforeDelete={confirmBeforeDelete}
                lockEpoch={lockEpoch}
                onDataUpdated={session.handleActiveScreenMutation}
                onLockedError={session.handleLockedError}
              />
            ) : screen === "assets-property" ? (
              <LoansPropertyScreen
                client={client}
                loansView={scopedLoans}
                propertiesView={scopedProperties}
                hasIgnoredPeople={ignoredPeople.size > 0}
                vehicles={scopedVehicles}
                people={session.people}
                policies={scopedPolicies}
                loansStatusFilter={session.loansStatusFilter}
                onLoansStatusFilterChange={session.setLoansStatusFilter}
                propertiesStatusFilter={session.propertiesStatusFilter}
                onPropertiesStatusFilterChange={session.setPropertiesStatusFilter}
                viewMode={viewMode}
                onChangeViewMode={handleChangeViewMode}
                maskAmounts={maskAmounts}
                enterAdvancesRow={enterAdvancesRow}
                showZeroBalances={showZeroBalances}
                onToggleShowZeroBalances={handleToggleShowZeroBalances}
                confirmBeforeDelete={confirmBeforeDelete}
                today={today}
                lockEpoch={lockEpoch}
                manualRefreshVersion={manualRefreshVersion}
                reportingCurrency={reportingCurrency}
                reportingScale={reportingScale}
                onDataUpdated={session.handleActiveScreenMutation}
                onLockedError={session.handleLockedError}
                onSelectRow={session.handleSelectRow}
              />
            ) : screen === "insurance" ? (
              <InsuranceVehiclesScreen
                client={client}
                policies={scopedPolicies}
                vehicles={scopedVehicles}
                people={session.people}
                accounts={session.accountsView.rows}
                properties={session.propertiesView.rows}
                policiesStatusFilter={session.policiesStatusFilter}
                onPoliciesStatusFilterChange={session.setPoliciesStatusFilter}
                viewMode={viewMode}
                onChangeViewMode={handleChangeViewMode}
                maskAmounts={maskAmounts}
                enterAdvancesRow={enterAdvancesRow}
                confirmBeforeDelete={confirmBeforeDelete}
                today={today}
                lockEpoch={lockEpoch}
                reportingCurrency={reportingCurrency}
                reportingScale={reportingScale}
                onDataUpdated={session.handleActiveScreenMutation}
                onLockedError={session.handleLockedError}
              />
            ) : screen === "budget" ? (
              <BudgetScreen
                client={client}
                view={scopedBudget}
                year={session.effectiveBudgetYm.year}
                month={session.effectiveBudgetYm.month}
                onChangeMonth={session.handleChangeBudgetMonth}
                people={session.people}
                accounts={session.accountsView.rows}
                properties={session.propertiesView.rows}
                policies={session.policies}
                viewMode={viewMode}
                onChangeViewMode={handleChangeViewMode}
                maskAmounts={maskAmounts}
                enterAdvancesRow={enterAdvancesRow}
                confirmBeforeDelete={confirmBeforeDelete}
                today={today}
                lockEpoch={lockEpoch}
                reportingCurrency={reportingCurrency}
                reportingScale={reportingScale}
                onDataUpdated={session.handleActiveScreenMutation}
                onLockedError={session.handleLockedError}
              />
            ) : screen === "contributions" ? (
              <ContributionsScreen
                client={client}
                overview={session.contributionsOverview}
                ignoredPersonIds={ignoredPersonIds}
                onChangeIgnoredPersonIds={changeIgnoredPersonIds}
                taxYear={session.effectiveContributionYear}
                onChangeTaxYear={session.setContributionTaxYear}
                people={session.people}
                accounts={session.accountsView.rows}
                subtypes={session.subtypes}
                viewMode={viewMode}
                onChangeViewMode={handleChangeViewMode}
                maskAmounts={maskAmounts}
                confirmBeforeDelete={confirmBeforeDelete}
                today={today}
                lockEpoch={lockEpoch}
                reportingCurrency={reportingCurrency}
                reportingScale={reportingScale}
                onDataUpdated={session.handleActiveScreenMutation}
                onLockedError={session.handleLockedError}
              />
            ) : screen === "tax" ? (
              <TaxScreen
                client={client}
                taxYears={session.taxYears}
                ignoredPeople={ignoredPeople}
                pinnedLinks={session.pinnedLinks}
                people={session.people}
                accounts={session.accountsView.rows}
                viewMode={viewMode}
                onChangeViewMode={handleChangeViewMode}
                maskAmounts={maskAmounts}
                enterAdvancesRow={enterAdvancesRow}
                confirmBeforeDelete={confirmBeforeDelete}
                today={today}
                lockEpoch={lockEpoch}
                reportingCurrency={reportingCurrency}
                reportingScale={reportingScale}
                onDataUpdated={session.handleActiveScreenMutation}
                onLockedError={session.handleLockedError}
              />
            ) : screen === "loyalty" ? (
              <LoyaltyScreen
                client={client}
                programs={scopedPrograms}
                activities={scopedActivities}
                people={session.people}
                accounts={session.accountsView.rows}
                viewMode={viewMode}
                onChangeViewMode={handleChangeViewMode}
                maskAmounts={maskAmounts}
                enterAdvancesRow={enterAdvancesRow}
                showZeroBalances={showZeroBalances || session.searchTarget?.table === "loyalty_program"}
                onToggleShowZeroBalances={handleToggleShowZeroBalances}
                confirmBeforeDelete={confirmBeforeDelete}
                today={today}
                lockEpoch={lockEpoch}
                reportingCurrency={reportingCurrency}
                reportingScale={reportingScale}
                onDataUpdated={session.handleActiveScreenMutation}
                onLockedError={session.handleLockedError}
              />
            ) : screen === "identity" ? (
              <IdentityScoresScreen
                client={client}
                documents={scopedDocuments}
                creditScores={scopedScores}
                latestCreditScores={scopedLatestScores}
                people={session.people}
                viewMode={viewMode}
                onChangeViewMode={handleChangeViewMode}
                maskAmounts={maskAmounts}
                confirmBeforeDelete={confirmBeforeDelete}
                today={today}
                lockEpoch={lockEpoch}
                onDataUpdated={session.handleActiveScreenMutation}
                onLockedError={session.handleLockedError}
              />
            ) : screen === "backup-export" ? (
              <BackupExportScreen
                client={client}
                exportable={session.exportableRegisters}
                mode={bookMode}
                readOnly={isReadOnlyMismatch}
                today={today}
                lockEpoch={lockEpoch}
                sessionGenRef={sessionGenRef}
                onLockedError={session.handleLockedError}
              />
            ) : (
              <RegisterGrid
                client={client}
                registerTab={session.registerTab}
                onRegisterTabChange={session.setRegisterTab}
                view={scopedRegister}
                people={session.people}
                filter={session.filter.person_id === globalPersonId ? session.filter : { ...session.filter, person_id: globalPersonId }}
                ignoredPeople={ignoredPeople}
                onFilterChange={session.setFilter}
                statusFilter={session.registerStatusFilter}
                onStatusFilterChange={session.setRegisterStatusFilter}
                today={today}
                reportingCurrency={reportingCurrency}
                reportingScale={reportingScale}
                density={settings.density}
                viewMode={viewMode}
                onChangeViewMode={handleChangeViewMode}
                maskAmounts={maskAmounts}
                enterAdvancesRow={enterAdvancesRow}
                showZeroBalances={showZeroBalances}
                onToggleShowZeroBalances={handleToggleShowZeroBalances}
                footerCollapsed={footerCollapsed}
                onFooterCollapsedChange={handleFooterCollapsedChange}
                savedLayout={settings.register_layouts[`register:${session.registerTab}`]}
                onSaveLayout={onSaveRegisterLayout}
                onDataUpdated={session.handleActiveScreenMutation}
                onBalanceSaved={session.handleRegisterBalanceSaved}
                onUndoApplied={session.handleRegisterUndoApplied}
                onCustomValueSaved={session.handleRegisterCustomValueSaved}
                undoCount={session.undoCount}
                undoTopLabel={session.undoTopLabel}
                onLockedError={session.handleLockedError}
                onSelectRow={session.handleSelectRow}
                highlightedRowId={session.highlightedRowId}
                customColumnDefs={session.customColumnDefs}
                customColumnValues={session.customColumnValues}
                attachmentsMeta={session.accountAttachmentsMeta}
                readOnly={isReadOnlyMismatch}
                lockEpoch={lockEpoch}
                manualRefreshVersion={manualRefreshVersion}
                onOpenCustomColumns={session.handleOpenCustomColumns}
                onOpenAttachments={session.handleOpenAttachments}
                onOpenNeedsReview={handleOpenNeedsReview}
                onAddAccount={canQuickAddAccount ? openAddAccount : undefined}
              />
            )}
          </ScreenErrorBoundary>
          </SearchTargetContext.Provider>
        </main>
        </ScreenChromeProvider>
      </div>

      </GlobalPersonFilterProvider>

      <BackToTopButton
        scrollContainerRef={mainContentRef}
        activeScreen={screen}
        lockEpoch={lockEpoch}
        reducedMotion={settings.reduced_motion}
      />

      {isMobile && (
        <MobileBottomNav
          activeScreen={screen}
          navSections={navSections}
          customOrder={Boolean(savedSidebarLayout?.length)}
          onCustomize={isReadOnlyMismatch ? undefined : () => setSidebarEditorEpoch(lockEpoch)}
          showCounts={showSidebarCounts}
          overdueAgendaCount={overdueAgendaCount}
          urgentOverflowCount={MOBILE_PRIMARY_SCREEN_SET.has("agenda") ? 0 : overdueAgendaCount}
          lockEpoch={lockEpoch}
          onNavigate={handleNavigateScreen}
        />
      )}

      {sidebarEditorEpoch === lockEpoch && !isReadOnlyMismatch && (
        <SidebarLayoutDialog
          initialLayout={sidebarLayout}
          isMobile={isMobile}
          lockEpoch={lockEpoch}
          onClose={() => setSidebarEditorEpoch(null)}
          onSave={async (layout) => {
            const generation = sessionGenRef.current;
            const summary = await client.updateBookSettings({ sidebar_layout: layout });
            if (sessionGenRef.current === generation) {
              session.applyBookSettingsSummary(summary);
              void session.handleManualRefresh();
              setSidebarEditorEpoch(null);
            }
          }}
        />
      )}

      {selectedRow && (
        <RowDetailDrawer
          client={client}
          row={selectedRow}
          today={today}
          readOnly={isReadOnlyMismatch}
          maskAmounts={maskAmounts}
          lockEpoch={lockEpoch}
          manualRefreshVersion={manualRefreshVersion}
          attachmentCount={selectedRowAttachmentCount}
          navPosition={drawerNavPosition}
          onNavigatePrev={handleDrawerNavigatePrev}
          onNavigateNext={handleDrawerNavigateNext}
          onOpenAttachments={session.handleOpenRowAttachmentsFromDrawer}
          onBalanceSaved={session.handleDrawerBalanceSaved}
          onDataUpdated={session.handleActiveScreenMutation}
          onRowUpdated={session.handleSelectedRowUpdated}
          onClose={session.clearSelectedRow}
          onLockedError={session.handleLockedError}
        />
      )}

      {session.customColumnsOpen && (
        <CustomColumnsModal
          open={session.customColumnsOpen}
          client={client}
          definitions={session.customColumnDefs}
          lockEpoch={lockEpoch}
          confirmBeforeDelete={confirmBeforeDelete}
          onClose={closeCustomColumns}
          onDataUpdated={session.handleCustomColumnsUpdated}
          onLockedError={session.handleLockedError}
        />
      )}

      {session.attachmentTarget && (
        <AttachmentsDrawer
          client={client}
          target={session.attachmentTarget}
          lockEpoch={lockEpoch}
          sessionGenRef={sessionGenRef}
          onClose={closeAttachments}
          onDataUpdated={session.handleAttachmentsUpdated}
          onLockedError={session.handleLockedError}
        />
      )}

      {session.addPersonOpen && (
        <AddPersonDialog
          open={session.addPersonOpen}
          client={client}
          lockEpoch={lockEpoch}
          onClose={closeAddPerson}
          onCreated={handleCoreCreated}
          onLockedError={session.handleLockedError}
        />
      )}

      {session.addAccountOpen && (
        <AddAccountDialog
          open={session.addAccountOpen}
          client={client}
          people={session.people}
          currencies={session.currencies}
          subtypes={session.subtypes}
          defaultCurrency={reportingCurrency}
          defaultKind={defaultAccountKindForScreen(screen)}
          defaultPersonId={
            screen === "net-worth"
              ? (session.netWorthFilter.person_id ?? null)
              : (session.filter.person_id ?? null)
          }
          lockEpoch={lockEpoch}
          onRequestAddPerson={handleSwitchAccountToAddPerson}
          onClose={closeAddAccount}
          onCreated={handleCoreCreated}
          onLockedError={session.handleLockedError}
        />
      )}

      {shortcutsOpen && (
        <ShortcutsModal
          open={shortcutsOpen}
          lockEpoch={lockEpoch}
          onClose={closeShortcuts}
        />
      )}

      <CommandPalette
        open={commandPaletteOpen}
        lockEpoch={lockEpoch}
        activeScreen={screen}
        viewMode={viewMode}
        maskAmounts={maskAmounts}
        showZeroBalances={showZeroBalances}
        sidebarCollapsed={sidebarCollapsed}
        headerCollapsed={headerCollapsed}
        fullSheetFocus={fullSheetFocus}
        hiddenScreens={hiddenNavScreens}
        highContrast={settings.high_contrast}
        density={settings.density}
        locale={locale}
        readOnly={isReadOnlyMismatch}
        accounts={paletteAccounts}
        onClose={closeCommandPalette}
        onNavigateScreen={handleNavigateScreen}
        onSelectAccount={session.handleSelectRow}
        onToggleViewMode={handleToggleViewMode}
        onToggleMaskAmounts={handleToggleMaskAmounts}
        onToggleShowZeroBalances={handlePaletteToggleShowZeroBalances}
        onToggleSidebar={isMobile ? undefined : handlePaletteToggleSidebar}
        onToggleHeader={canToggleScreenChrome ? toggleHeaderCollapsed : undefined}
        onToggleFullSheetFocus={canToggleScreenChrome ? toggleFullSheetFocus : undefined}
        onToggleHighContrast={handlePaletteToggleHighContrast}
        onCycleDensity={handlePaletteCycleDensity}
        onToggleLocale={handleToggleLocale}
        onRefresh={handlePaletteRefresh}
        onAddAccount={openAddAccount}
        onAddPerson={openAddPerson}
        onOpenSettingsBlade={openSettingsBlade}
        onOpenShortcuts={openShortcuts}
        onLockLedger={triggerManualLock}
      />
    </div>
    </LedgerReadOnlyContext.Provider>
  );
}

export interface AppProps {
  client?: CaiShenClient;
}

export function App({ client = defaultClient }: AppProps) {
  const {
    settings,
    localeReady,
    updateSettings,
    saveRegisterLayout,
    recordRecentBook,
    refreshHostedRecents,
    flushPendingSettingsSave,
  } = useDevicePreferences(client);

  return (
    <I18nProvider initialLocale={localeReady} dateFormat={settings.date_format ?? "locale"}>
      <SettingsLocaleSync language={settings.language} />
      <ToastProvider>
        <PrivacyMaskProvider
          maskAmounts={Boolean(settings.mask_amounts)}
          maskMode={settings.mask_amounts_mode ?? "hover_peek"}
        >
          <ContextMenuProvider>
            <TableColumnsProvider
              registerLayouts={settings.register_layouts}
              onSaveRegisterLayout={saveRegisterLayout}
            >
              <AppInner
                client={client}
                settings={settings}
                onUpdateSettings={updateSettings}
                onSaveRegisterLayout={saveRegisterLayout}
                onRecordRecentBook={recordRecentBook}
                onRefreshHostedRecents={refreshHostedRecents}
                onFlushSettingsSave={flushPendingSettingsSave}
              />
              <LiveAnnouncerRegion />
            </TableColumnsProvider>
          </ContextMenuProvider>
        </PrivacyMaskProvider>
      </ToastProvider>
    </I18nProvider>
  );
}

function SettingsLocaleSync({ language }: { language: string }) {
  const { locale, setLocale } = useI18n();
  useEffect(() => {
    const sync = () => {
      const resolved = resolveLocale(language);
      if (resolved !== locale) {
        setLocale(resolved);
      }
    };
    sync();
    if (language !== "system" || typeof window === "undefined") {
      return;
    }
    window.addEventListener("languagechange", sync);
    return () => {
      window.removeEventListener("languagechange", sync);
    };
  }, [language, locale, setLocale]);
  return null;
}

export default App;
