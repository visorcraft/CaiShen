// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import type { ActiveScreen } from "@/hooks/appDefaults";
import { ALT_NUMBER_SCREENS, SCREEN_NAV_SPECS, type AltNavDigit } from "@/hooks/appNav";
import { useI18n } from "@/i18n/I18nProvider";
import type { AccountRowDto, ViewMode } from "@/ipc/types";
import type { DensityMode } from "@/themes/themes";
import type { SettingsBladeId } from "./SettingsPage";
import { localizeKind } from "./StalenessBadge";
import { MaskedValue } from "./MaskedValue";
import { useDialogA11y } from "./useDialogA11y";
import { formatShortcut } from "./shortcutFormat";

export const MAX_PALETTE_ACCOUNT_RESULTS = 8;
export const MAX_PALETTE_RECENT = 5;

const EMPTY_HIDDEN_SCREENS: readonly string[] = [];

const ALT_DIGIT_BY_SCREEN: Partial<Record<ActiveScreen, AltNavDigit>> = {};
for (const [digit, screen] of Object.entries(ALT_NUMBER_SCREENS) as Array<
  [string, ActiveScreen]
>) {
  ALT_DIGIT_BY_SCREEN[screen] = Number(digit) as AltNavDigit;
}

function nextDensityMode(current: DensityMode): DensityMode {
  if (current === "compact") {
    return "normal";
  }
  if (current === "normal") {
    return "spacious";
  }
  return "compact";
}

export interface CommandPaletteProps {
  open: boolean;
  lockEpoch: number;
  activeScreen: ActiveScreen;
  viewMode?: ViewMode;
  maskAmounts?: boolean;
  showZeroBalances?: boolean;
  sidebarCollapsed?: boolean;
  headerCollapsed?: boolean;
  fullSheetFocus?: boolean;
  hiddenScreens?: readonly string[];
  highContrast?: boolean;
  density?: DensityMode;
  locale?: string;
  readOnly: boolean;
  accounts?: readonly AccountRowDto[];
  onClose: () => void;
  onNavigateScreen: (screen: ActiveScreen) => void;
  onSelectAccount?: (account: AccountRowDto) => void;
  onToggleViewMode?: () => void;
  onToggleMaskAmounts: () => void;
  onToggleShowZeroBalances?: () => void;
  onToggleSidebar?: () => void;
  onToggleHeader?: () => void;
  onToggleFullSheetFocus?: () => void;
  onToggleHighContrast?: () => void;
  onCycleDensity?: () => void;
  onToggleLocale?: () => void;
  onRefresh?: () => void;
  onAddAccount: () => void;
  onAddPerson: () => void;
  onOpenSettingsBlade: (blade: SettingsBladeId) => void;
  onOpenShortcuts: () => void;
  onLockLedger: () => void;
}

type CommandGroup = "recent" | "navigation" | "accounts" | "actions" | "settings";

interface PaletteItem {
  id: string;
  optionId?: string;
  testId?: string;
  isRecent?: boolean;
  group: CommandGroup;
  label: string;
  subtitle?: string;
  balanceText?: string;
  closed?: boolean;
  searchText: string;
  shortcut?: string;
  current?: boolean;
  danger?: boolean;
  run: () => void;
}

const SCREEN_KEYWORDS: Readonly<Record<Exclude<ActiveScreen, "backup-export">, string>> = {
  "needs-review": "review stale inbox queue check",
  "net-worth": "net worth assets liabilities snapshot total",
  register: "register all accounts grid ledger",
  "credit-cards": "credit cards debt apr annual fee",
  "bank-accounts": "bank accounts checking savings cash",
  investments: "investments brokerage stocks quotes",
  retirement: "retirement 401k ira pension",
  education: "education 529 tuition courses",
  benefits: "benefits employer perks hsa fsa",
  "assets-property": "assets property real estate home mortgage loans vehicles",
  insurance: "insurance policies auto home life health",
  budget: "budget monthly bills recurring subscriptions",
  contributions: "contributions limits annual ira 401k",
  tax: "tax payments estimated quarterly irs",
  loyalty: "loyalty points miles rewards programs",
  identity: "identity documents passport credit scores",
  agenda: "reminders agenda alerts deadlines upcoming",
};

function matchesQuery(searchText: string, tokens: readonly string[]): boolean {
  if (tokens.length === 0) {
    return true;
  }
  const haystack = searchText.toLowerCase();
  for (const token of tokens) {
    if (!haystack.includes(token)) {
      return false;
    }
  }
  return true;
}

export const CommandPalette = memo(function CommandPalette({
  open,
  lockEpoch,
  activeScreen,
  viewMode = "boxes",
  maskAmounts = false,
  showZeroBalances = true,
  sidebarCollapsed = false,
  headerCollapsed = false,
  fullSheetFocus = false,
  hiddenScreens = EMPTY_HIDDEN_SCREENS,
  highContrast = false,
  density = "normal",
  locale,
  readOnly,
  accounts,
  onClose,
  onNavigateScreen,
  onSelectAccount,
  onToggleViewMode,
  onToggleMaskAmounts,
  onToggleShowZeroBalances,
  onToggleSidebar,
  onToggleHeader,
  onToggleFullSheetFocus,
  onToggleHighContrast,
  onCycleDensity,
  onToggleLocale,
  onRefresh,
  onAddAccount,
  onAddPerson,
  onOpenSettingsBlade,
  onOpenShortcuts,
  onLockLedger,
}: CommandPaletteProps) {
  const { t, formatMoney, locale: i18nLocale } = useI18n();
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const itemRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const openEpochRef = useRef<number>(lockEpoch);
  const lastLockEpochRef = useRef<number>(lockEpoch);

  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const [recentIds, setRecentIds] = useState<string[]>([]);

  useDialogA11y({ open, containerRef: dialogRef, onClose });

  useLayoutEffect(() => {
    if (lastLockEpochRef.current !== lockEpoch) {
      lastLockEpochRef.current = lockEpoch;
      setRecentIds([]);
    }
  }, [lockEpoch]);

  useLayoutEffect(() => {
    if (!open) {
      openEpochRef.current = lockEpoch;
      return;
    }
    if (openEpochRef.current !== lockEpoch) {
      openEpochRef.current = lockEpoch;
      onClose();
    }
  }, [open, lockEpoch, onClose]);

  useLayoutEffect(() => {
    if (open) {
      setQuery("");
      setActiveIndex(0);
      inputRef.current?.focus();
    }
  }, [open]);

  const allItems = useMemo<PaletteItem[]>(() => {
    const items: PaletteItem[] = [];
    const hiddenScreenSet = new Set(hiddenScreens);

    for (const spec of SCREEN_NAV_SPECS) {
      const label = t(spec.labelKey);
      const extra = SCREEN_KEYWORDS[spec.id as Exclude<ActiveScreen, "backup-export">] ?? "";
      const altDigit = ALT_DIGIT_BY_SCREEN[spec.id];
      items.push({
        id: `nav-${spec.id}`,
        group: "navigation",
        label,
        searchText: `${label} ${spec.id} ${extra} navigation screen jump`,
        shortcut:
          altDigit !== undefined && !hiddenScreenSet.has(spec.id)
            ? `Alt+${altDigit}`
            : undefined,
        current: activeScreen === spec.id,
        run: () => onNavigateScreen(spec.id),
      });
    }

    if (onToggleViewMode) {
      const viewToggleLabel =
        viewMode === "spreadsheet" ? t("ctx-switch-boxes") : t("ctx-switch-spreadsheet");
      items.push({
        id: "action-toggle-view-mode",
        group: "actions",
        label: viewToggleLabel,
        searchText: `${viewToggleLabel} boxes spreadsheet view mode toggle`,
        run: onToggleViewMode,
      });
    }

    if (onToggleShowZeroBalances) {
      const hideZeroLabel = showZeroBalances
        ? t("palette-action-hide-zero-on")
        : t("palette-action-hide-zero-off");
      items.push({
        id: "action-hide-zero",
        testId: "palette-item-action-hide-zero",
        group: "actions",
        label: hideZeroLabel,
        searchText: `${hideZeroLabel} zero $0 balances hide show filter toggle`,
        run: onToggleShowZeroBalances,
      });
    }

    if (onToggleSidebar) {
      const sidebarToggleLabel = sidebarCollapsed
        ? t("palette-action-sidebar-expand")
        : t("palette-action-sidebar-collapse");
      items.push({
        id: "action-toggle-sidebar",
        group: "actions",
        label: sidebarToggleLabel,
        searchText: `${sidebarToggleLabel} toggle sidebar collapse expand rail navigation`,
        shortcut: formatShortcut("Mod+B"),
        run: onToggleSidebar,
      });
    }

    if (onToggleHeader) {
      const headerLabel = headerCollapsed ? t("ctx-header-expand") : t("ctx-header-collapse");
      items.push({
        id: "action-toggle-header",
        group: "actions",
        label: headerLabel,
        searchText: `${headerLabel} ${t("screen-header-toggle")} header ribbon filters summary collapse expand toggle`,
        shortcut: formatShortcut("Mod+Shift+H"),
        run: onToggleHeader,
      });
    }

    if (onToggleFullSheetFocus) {
      const focusLabel = fullSheetFocus
        ? t("ctx-full-sheet-focus-exit")
        : t("ctx-full-sheet-focus-enter");
      items.push({
        id: "action-toggle-full-sheet-focus",
        group: "actions",
        label: focusLabel,
        searchText: `${focusLabel} ${t("full-sheet-focus-toggle")} focus mode full sheet zen hide sidebar header toggle`,
        shortcut: formatShortcut("Mod+Shift+Z"),
        run: onToggleFullSheetFocus,
      });
    }

    if (onToggleHighContrast) {
      const contrastLabel = highContrast
        ? t("palette-action-contrast-off")
        : t("palette-action-contrast-on");
      items.push({
        id: "action-contrast",
        testId: "palette-item-action-contrast",
        group: "actions",
        label: contrastLabel,
        searchText: `${contrastLabel} high contrast accessibility borders wcag toggle`,
        run: onToggleHighContrast,
      });
    }

    if (onCycleDensity) {
      const densityLabelKey = (mode: DensityMode) =>
        mode === "compact"
          ? "settings-density-compact"
          : mode === "spacious"
            ? "settings-density-spacious"
            : "settings-density-normal";
      const currentDensityLabel = t(densityLabelKey(density));
      const nextDensityLabel = t(densityLabelKey(nextDensityMode(density)));
      const densityLabel = t("palette-action-density-cycle");
      const densitySubtitle = t("palette-action-density-subtitle", {
        current: currentDensityLabel,
        next: nextDensityLabel,
      });
      items.push({
        id: "action-density",
        testId: "palette-item-action-density",
        group: "actions",
        label: densityLabel,
        subtitle: densitySubtitle,
        searchText: `${densityLabel} ${densitySubtitle} density compact normal spacious row spacing`,
        run: onCycleDensity,
      });
    }

    if (onToggleLocale) {
      const effectiveLocale = (locale ?? i18nLocale).toLowerCase();
      const isThai = effectiveLocale.startsWith("th");
      const localeLabel = isThai
        ? t("palette-action-locale-en")
        : t("palette-action-locale-th");
      items.push({
        id: "action-locale",
        testId: "palette-item-action-locale",
        group: "actions",
        label: localeLabel,
        searchText: `${localeLabel} language locale thai ไทย english en th switch translate`,
        run: onToggleLocale,
      });
    }

    const maskLabel = maskAmounts
      ? t("palette-action-toggle-mask-off")
      : t("palette-action-toggle-mask-on");
    items.push({
      id: "action-toggle-mask-amounts",
      group: "actions",
      label: maskLabel,
      searchText: `${maskLabel} mask amounts privacy hide show balances toggle`,
      shortcut: formatShortcut("Mod+Shift+M"),
      run: onToggleMaskAmounts,
    });

    if (onRefresh) {
      const refreshLabel = t("palette-action-refresh");
      items.push({
        id: "action-refresh",
        testId: "palette-item-action-refresh",
        group: "actions",
        label: refreshLabel,
        searchText: `${refreshLabel} reload sync refresh ledger data view`,
        shortcut: "F5",
        run: onRefresh,
      });
    }

    if (!readOnly) {
      const addAccountLabel = t("ctx-add-account");
      items.push({
        id: "action-add-account",
        group: "actions",
        label: addAccountLabel,
        searchText: `${addAccountLabel} new create account`,
        run: onAddAccount,
      });

      const addPersonLabel = t("nav-add-person");
      items.push({
        id: "action-add-person",
        group: "actions",
        label: addPersonLabel,
        searchText: `${addPersonLabel} new create person member owner`,
        run: onAddPerson,
      });
    }

    const shortcutsLabel = t("ctx-shortcuts");
    items.push({
      id: "action-shortcuts",
      group: "actions",
      label: shortcutsLabel,
      searchText: `${shortcutsLabel} keyboard hotkeys help reference`,
      shortcut: "?",
      run: onOpenShortcuts,
    });

    const lockLabel = t("ctx-lock-ledger");
    items.push({
      id: "action-lock-ledger",
      group: "actions",
      label: lockLabel,
      searchText: `${lockLabel} lock book security sign out`,
      shortcut: formatShortcut("Mod+Shift+L"),
      danger: true,
      run: onLockLedger,
    });

    const settingsEntries: ReadonlyArray<{
      blade: SettingsBladeId;
      label: string;
      keywords: string;
    }> = [
      {
        blade: "appearance",
        label: t("palette-action-settings-appearance"),
        keywords: "settings appearance theme dark light contrast motion density",
      },
      {
        blade: "workflow",
        label: t("palette-action-settings-workflow"),
        keywords: "settings workflow defaults view mode mask zero balances sidebar modules auto-collapse",
      },
      {
        blade: "language",
        label: t("palette-action-settings-language"),
        keywords: `${t("settings-blade-language")} ${t("settings-blade-keywords-language")} settings language`,
      },
      {
        blade: "ledger-security",
        label: t("palette-action-settings-ledger"),
        keywords: "settings ledger security passphrase auto-lock currency timezone",
      },
      {
        blade: "people",
        label: t("palette-action-settings-people"),
        keywords: `${t("settings-blade-people")} ${t("settings-blade-keywords-people")} settings people`,
      },
      {
        blade: "reminders",
        label: t("palette-action-settings-reminders"),
        keywords: "settings reminders alerts notifications agenda",
      },
      {
        blade: "backup-export",
        label: t("palette-action-settings-backup"),
        keywords: "settings backup export csv json archive restore",
      },
      {
        blade: "about",
        label: t("nav-about"),
        keywords: "settings about version license credits",
      },
      {
        blade: "ai-mcp",
        label: t("palette-action-settings-mcp"),
        keywords: "settings ai mcp model context protocol host server",
      },
    ];

    for (const entry of settingsEntries) {
      items.push({
        id: `settings-${entry.blade}`,
        group: "settings",
        label: entry.label,
        searchText: `${entry.label} ${entry.keywords}`,
        run: () => onOpenSettingsBlade(entry.blade),
      });
    }

    return items;
  }, [
    activeScreen,
    density,
    fullSheetFocus,
    headerCollapsed,
    hiddenScreens,
    highContrast,
    i18nLocale,
    locale,
    maskAmounts,
    onAddAccount,
    onAddPerson,
    onCycleDensity,
    onLockLedger,
    onNavigateScreen,
    onOpenSettingsBlade,
    onOpenShortcuts,
    onRefresh,
    onToggleHighContrast,
    onToggleLocale,
    onToggleMaskAmounts,
    onToggleShowZeroBalances,
    onToggleSidebar,
    onToggleHeader,
    onToggleFullSheetFocus,
    onToggleViewMode,
    readOnly,
    showZeroBalances,
    sidebarCollapsed,
    t,
    viewMode,
  ]);

  const buildAccountItem = useCallback(
    (acct: AccountRowDto): PaletteItem => {
      const localizedKind = localizeKind(acct.kind, t);
      const subtitleParts: string[] = [localizedKind];
      if (acct.last4 && acct.last4.trim().length > 0) {
        subtitleParts.push(`\u2022\u2022\u2022\u2022${acct.last4.trim()}`);
      }
      if (acct.owner_names.length > 0) {
        subtitleParts.push(acct.owner_names.join(", "));
      }
      return {
        id: `account-${acct.id}`,
        testId: `palette-item-account-${acct.id}`,
        group: "accounts",
        label: acct.name,
        subtitle: subtitleParts.join(" \u00B7 "),
        balanceText: formatMoney(acct.balance_minor, acct.currency, acct.currency_scale),
        closed: Boolean(acct.closed_on),
        searchText: acct.name,
        run: () => onSelectAccount?.(acct),
      };
    },
    [formatMoney, onSelectAccount, t],
  );

  const filteredItems = useMemo<PaletteItem[]>(() => {
    const trimmedLower = query.trim().toLowerCase();
    const tokens = trimmedLower
      .split(/\s+/)
      .filter((tok) => tok.length > 0);
    const navItems: PaletteItem[] = [];
    const actionItems: PaletteItem[] = [];
    const settingsItems: PaletteItem[] = [];
    for (const item of allItems) {
      if (!matchesQuery(item.searchText, tokens)) {
        continue;
      }
      if (item.group === "navigation") {
        navItems.push(item);
      } else if (item.group === "actions") {
        actionItems.push(item);
      } else if (item.group === "settings") {
        settingsItems.push(item);
      }
    }

    const recentItems: PaletteItem[] = [];
    if (tokens.length === 0 && recentIds.length > 0) {
      const allById = new Map<string, PaletteItem>();
      for (const item of allItems) {
        allById.set(item.id, item);
      }
      const accountsById = new Map<string, AccountRowDto>();
      if (accounts && accounts.length > 0) {
        for (const acct of accounts) {
          accountsById.set(`account-${acct.id}`, acct);
        }
      }
      for (const id of recentIds) {
        let base: PaletteItem | undefined = allById.get(id);
        if (!base) {
          const acct = accountsById.get(id);
          if (acct) {
            base = buildAccountItem(acct);
          }
        }
        if (base) {
          recentItems.push({
            ...base,
            group: "recent",
            optionId: `recent-${base.id}`,
            testId: `palette-recent-${base.id}`,
            isRecent: true,
          });
        }
      }
    }

    const accountItems: PaletteItem[] = [];
    if (tokens.length > 0 && accounts && accounts.length > 0) {
      const matched: Array<{
        acct: AccountRowDto;
        isClosed: boolean;
        rank: number;
      }> = [];
      for (const acct of accounts) {
        const localizedKind = localizeKind(acct.kind, t);
        const searchText = [
          acct.name,
          acct.last4 ?? "",
          acct.subtype ?? "",
          acct.kind,
          localizedKind,
          acct.currency,
          acct.owner_names.join(" "),
        ].join(" ");
        if (!matchesQuery(searchText, tokens)) {
          continue;
        }
        const nameLower = acct.name.toLowerCase();
        const last4Lower = (acct.last4 ?? "").toLowerCase();
        let rank = 4;
        if (nameLower === trimmedLower) {
          rank = 0;
        } else if (nameLower.startsWith(trimmedLower)) {
          rank = 1;
        } else if (
          last4Lower === trimmedLower ||
          (last4Lower.length > 0 && last4Lower.startsWith(trimmedLower)) ||
          nameLower.split(/\s+/).some((word) => word.startsWith(trimmedLower))
        ) {
          rank = 2;
        } else if (nameLower.includes(trimmedLower)) {
          rank = 3;
        }
        matched.push({
          acct,
          isClosed: Boolean(acct.closed_on),
          rank,
        });
      }

      matched.sort((a, b) => {
        if (a.isClosed !== b.isClosed) {
          return a.isClosed ? 1 : -1;
        }
        if (a.rank !== b.rank) {
          return a.rank - b.rank;
        }
        const nameCmp = a.acct.name.localeCompare(b.acct.name, undefined, {
          sensitivity: "base",
        });
        if (nameCmp !== 0) {
          return nameCmp;
        }
        return a.acct.id - b.acct.id;
      });

      for (const entry of matched.slice(0, MAX_PALETTE_ACCOUNT_RESULTS)) {
        accountItems.push(buildAccountItem(entry.acct));
      }
    }

    return [...recentItems, ...navItems, ...accountItems, ...actionItems, ...settingsItems];
  }, [accounts, allItems, buildAccountItem, query, recentIds, t]);

  const safeActiveIndex =
    filteredItems.length === 0 ? -1 : Math.min(activeIndex, filteredItems.length - 1);

  useEffect(() => {
    if (!open || safeActiveIndex < 0) {
      return;
    }
    const el = itemRefs.current[safeActiveIndex];
    if (el && typeof el.scrollIntoView === "function") {
      el.scrollIntoView({ block: "nearest" });
    }
  }, [open, safeActiveIndex]);

  const executeItem = useCallback(
    (item: PaletteItem) => {
      if (item.id !== "action-lock-ledger") {
        setRecentIds((prev) =>
          [item.id, ...prev.filter((id) => id !== item.id)].slice(0, MAX_PALETTE_RECENT),
        );
      }
      onClose();
      item.run();
    },
    [onClose],
  );

  const handleInputKeyDown = useCallback(
    (e: KeyboardEvent<HTMLInputElement>) => {
      const count = filteredItems.length;
      if (e.key === "ArrowDown") {
        e.preventDefault();
        if (count > 0) {
          setActiveIndex((prev) => (prev + 1) % count);
        }
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        if (count > 0) {
          setActiveIndex((prev) => (prev - 1 + count) % count);
        }
      } else if (e.key === "Home") {
        if (count > 0) {
          e.preventDefault();
          setActiveIndex(0);
        }
      } else if (e.key === "End") {
        if (count > 0) {
          e.preventDefault();
          setActiveIndex(count - 1);
        }
      } else if (e.key === "Enter") {
        if (safeActiveIndex >= 0 && safeActiveIndex < count) {
          e.preventDefault();
          executeItem(filteredItems[safeActiveIndex]!);
        }
      }
    },
    [executeItem, filteredItems, safeActiveIndex],
  );

  const groupedSections = useMemo(() => {
    const groups: Array<{
      group: CommandGroup;
      title: string;
      entries: Array<{ item: PaletteItem; flatIndex: number }>;
    }> = [];
    const groupTitles: Record<CommandGroup, string> = {
      recent: t("palette-group-recent"),
      navigation: t("palette-group-navigation"),
      accounts: t("palette-group-accounts"),
      actions: t("palette-group-actions"),
      settings: t("palette-group-settings"),
    };
    const byGroup = new Map<CommandGroup, Array<{ item: PaletteItem; flatIndex: number }>>();
    filteredItems.forEach((item, flatIndex) => {
      const list = byGroup.get(item.group) ?? [];
      list.push({ item, flatIndex });
      byGroup.set(item.group, list);
    });
    for (const group of ["recent", "navigation", "accounts", "actions", "settings"] as const) {
      const entries = byGroup.get(group);
      if (entries && entries.length > 0) {
        groups.push({ group, title: groupTitles[group], entries });
      }
    }
    return groups;
  }, [filteredItems, t]);

  if (!open) {
    return null;
  }

  const activeItem = safeActiveIndex >= 0 ? filteredItems[safeActiveIndex] : undefined;
  const activeDescendantId = activeItem
    ? `command-palette-option-${activeItem.optionId ?? activeItem.id}`
    : undefined;

  return (
    <div
      ref={dialogRef}
      tabIndex={-1}
      className="modal-backdrop modal-backdrop--palette"
      role="dialog"
      aria-modal="true"
      aria-label={t("palette-title")}
      data-testid="command-palette"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
    >
      <div className="command-palette">
        <div className="command-palette-header">
          <input
            ref={inputRef}
            type="text"
            className="command-palette-input"
            data-testid="command-palette-input"
            role="combobox"
            aria-expanded="true"
            aria-controls="command-palette-listbox"
            aria-autocomplete="list"
            aria-activedescendant={activeDescendantId}
            aria-label={t("palette-search-label")}
            placeholder={t("palette-placeholder")}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActiveIndex(0);
            }}
            onKeyDown={handleInputKeyDown}
          />
          <button
            type="button"
            className="btn-sm btn-subtle"
            aria-label={t("settings-close")}
            data-testid="command-palette-close"
            onClick={onClose}
          >
            <kbd className="kbd-key" aria-hidden="true">Esc</kbd>
          </button>
        </div>

        <div
          id="command-palette-listbox"
          className="command-palette-list"
          role="listbox"
          aria-label={t("palette-title")}
        >
          {groupedSections.length === 0 ? (
            <div className="command-palette-empty" role="status">
              {t("palette-empty")}
            </div>
          ) : (
            groupedSections.map((section) => (
              <div
                key={section.group}
                className="command-palette-group"
                role="group"
                aria-label={section.title}
                data-testid={`palette-group-${section.group}`}
              >
                {section.group === "recent" ? (
                  <div className="command-palette-group-header command-palette-group-header--with-action">
                    <div className="command-palette-group-label" aria-hidden="true">
                      {section.title}
                    </div>
                    <button
                      type="button"
                      className="command-palette-recent-clear"
                      data-testid="palette-recent-clear"
                      onClick={() => {
                        setRecentIds([]);
                        setActiveIndex(0);
                        inputRef.current?.focus();
                      }}
                    >
                      {t("palette-recent-clear")}
                    </button>
                  </div>
                ) : (
                  <div className="command-palette-group-label" aria-hidden="true">
                    {section.title}
                  </div>
                )}
                {section.entries.map(({ item, flatIndex }) => {
                  const isActive = flatIndex === safeActiveIndex;
                  const optionKey = item.optionId ?? item.id;
                  return (
                    <button
                      key={optionKey}
                      id={`command-palette-option-${optionKey}`}
                      ref={(el) => {
                        itemRefs.current[flatIndex] = el;
                      }}
                      type="button"
                      role="option"
                      aria-selected={isActive}
                      tabIndex={-1}
                      data-testid={item.testId ?? `command-palette-item-${item.id}`}
                      data-palette-recent={item.isRecent ? "true" : undefined}
                      className={`command-palette-item${
                        isActive ? " command-palette-item--active" : ""
                      }${item.danger ? " command-palette-item--danger" : ""}`}
                      onMouseEnter={() => setActiveIndex(flatIndex)}
                      onClick={() => executeItem(item)}
                    >
                      <span className="command-palette-item-main">
                        <span className="command-palette-item-label">{item.label}</span>
                        {item.subtitle && (
                          <span className="command-palette-item-subtitle">{item.subtitle}</span>
                        )}
                      </span>
                      <span className="command-palette-item-meta">
                        {item.closed && (
                          <span className="command-palette-badge command-palette-badge--muted">
                            {t("badge-closed")}
                          </span>
                        )}
                        {item.balanceText !== undefined && (
                          <MaskedValue
                            value={item.balanceText}
                            masked={maskAmounts}
                            className="command-palette-item-balance mono-num"
                          />
                        )}
                        {item.current && (
                          <span className="command-palette-badge">
                            {t("palette-current-badge")}
                          </span>
                        )}
                        {item.shortcut && <kbd className="kbd-key">{item.shortcut}</kbd>}
                      </span>
                    </button>
                  );
                })}
              </div>
            ))
          )}
        </div>

        <div className="command-palette-footer">
          <span className="field-hint">{t("palette-footer-hint")}</span>
        </div>
      </div>
    </div>
  );
});
