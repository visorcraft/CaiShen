import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
  type MutableRefObject,
} from "react";
import caishenIconUrl from "@/assets/caishen-icon.png";
import {
  DEFAULT_AGENDA_SETTINGS,
  DEFAULT_SETTINGS,
  START_SCREEN_IDS,
  normalizeClipboardClearSeconds,
} from "@/hooks/appDefaults";
import { OPTIONAL_NAV_SCREENS, SCREEN_NAV_LABEL_KEY } from "@/hooks/appNav";
import { buildTimeZoneOptions, defaultCurrencyScale } from "@/i18n/format";
import {
  getLocaleDisplayName,
  resolveLocale,
  useI18n,
} from "@/i18n/I18nProvider";
import type { StaticMessageId } from "@/i18n/keys";
import type { CaiShenClient } from "@/ipc/client";
import type {
  AboutInfoDto,
  AccountRowDto,
  AccountStatusDefault,
  AgendaSettingsDto,
  AuditLogEntryDto,
  BookHealthReportDto,
  BookMode,
  BookSettingsSummaryDto,
  BookStatusDto,
  CurrencyDto,
  DateDisplayFormat,
  DeviceSettingsDto,
  ExportableRegistersDto,
  McpInfoDto,
  PersonDto,
  ViewMode,
} from "@/ipc/types";
import {
  GREXA_THEMES,
  normalizeDensity,
  type DensityMode,
  type ThemeId,
} from "@/themes/themes";
import {
  AboutPages,
  FALLBACK_ABOUT_INFO,
  type AboutSubView,
} from "./AboutPages";
import { BackupExportScreen } from "./BackupExportScreen";
import {
  SettingsPeopleBlade,
  computePersonUsageCounts,
  type PersonUsageAccountInput,
  type PersonUsageSummary,
} from "./SettingsPeopleBlade";
import {
  SettingsRemindersPreviewCard,
  buildRemindersHorizonPreview,
  type ReminderHorizonCategoryId,
  type ReminderHorizonRow,
  type RemindersHorizonInput,
  type RemindersHorizonPreview,
} from "./SettingsRemindersPreview";
import {
  SettingsHostedDiagnosticsCard,
  type SettingsHostedDiagnosticsCardProps,
} from "./SettingsHostedDiagnosticsCard";
import {
  validateHostedServerUrl,
  type HostedUrlValidationResult,
  type HostedUrlValidationStatus,
} from "./hostedUrlValidation";
import {
  SettingsSecurityOverviewCard,
  computeSecurityPostureSummary,
  type SecurityPostureMetaInput,
  type SecurityPostureSummary,
} from "./SettingsSecurityOverviewCard";
import { copyPlainText } from "./ContextMenu";
import { StatusBanner, type BannerMessage } from "./StatusBanner";
import { TabBar } from "./TabBar";
import { useToast } from "./ToastProvider";
import { ViewModeToggle, serializeTableToTsv } from "./spreadsheet";
import { useScreenActions } from "./useScreenActions";

export {
  SettingsHostedDiagnosticsCard,
  SettingsRemindersPreviewCard,
  SettingsSecurityOverviewCard,
  buildRemindersHorizonPreview,
  computePersonUsageCounts,
  computeSecurityPostureSummary,
  validateHostedServerUrl,
  type HostedUrlValidationResult,
  type HostedUrlValidationStatus,
  type PersonUsageAccountInput,
  type PersonUsageSummary,
  type ReminderHorizonCategoryId,
  type ReminderHorizonRow,
  type RemindersHorizonInput,
  type RemindersHorizonPreview,
  type SecurityPostureMetaInput,
  type SecurityPostureSummary,
  type SettingsHostedDiagnosticsCardProps,
};

export const VIEW_LAYOUT_STORAGE_KEYS = [
  "caishen.sidebarCollapsed",
  "caishen.headerCollapsed",
  "caishen.footerCollapsed",
  "caishen.sidebar.collapsedSections",
] as const;

export const VIEW_LAYOUT_RESET_EVENT = "caishen:view-layout-reset";

export function clearViewLayoutStorage(): void {
  try {
    if (typeof window === "undefined" || !window.localStorage) {
      return;
    }
    for (const key of VIEW_LAYOUT_STORAGE_KEYS) {
      window.localStorage.removeItem(key);
    }
  } catch {
    // Ignore storage errors in restricted WebViews or test environments.
  }
}

export function buildResetViewLayoutSettings(
  current: DeviceSettingsDto,
): DeviceSettingsDto {
  return {
    ...current,
    theme: DEFAULT_SETTINGS.theme,
    density: DEFAULT_SETTINGS.density,
    high_contrast: DEFAULT_SETTINGS.high_contrast,
    reduced_motion: DEFAULT_SETTINGS.reduced_motion,
    view_mode: DEFAULT_SETTINGS.view_mode,
    show_zero_balances: DEFAULT_SETTINGS.show_zero_balances,
    show_sidebar_counts: DEFAULT_SETTINGS.show_sidebar_counts,
    mask_amounts: DEFAULT_SETTINGS.mask_amounts,
    register_layouts: {},
  };
}

export type AuditActionCategory = "create" | "update" | "delete" | "security" | "other";

const AUDIT_DELETE_TOKENS = ["delete", "remove", "purge", "close", "archive"] as const;
const AUDIT_SECURITY_TOKENS = [
  "unlock",
  "lock",
  "rekey",
  "passphrase",
  "backup",
  "export",
  "secret",
  "oauth",
  "token",
  "health",
  "compact",
  "mcp",
] as const;
const AUDIT_CREATE_TOKENS = ["create", "add", "insert", "log", "import", "init"] as const;
const AUDIT_UPDATE_TOKENS = [
  "update",
  "save",
  "set",
  "edit",
  "confirm",
  "reopen",
  "undo",
  "rename",
] as const;

export function classifyAuditAction(action: string): AuditActionCategory {
  const normalized = action.trim().toLowerCase();
  if (!normalized) return "other";
  if (AUDIT_DELETE_TOKENS.some((tok) => normalized.includes(tok))) return "delete";
  if (AUDIT_SECURITY_TOKENS.some((tok) => normalized.includes(tok))) return "security";
  if (AUDIT_CREATE_TOKENS.some((tok) => normalized.includes(tok))) return "create";
  if (AUDIT_UPDATE_TOKENS.some((tok) => normalized.includes(tok))) return "update";
  return "other";
}

export function auditActionBadgeClass(category: AuditActionCategory): string {
  switch (category) {
    case "create":
      return "badge badge--fresh";
    case "update":
      return "badge badge--info";
    case "delete":
      return "badge badge--stale";
    case "security":
      return "badge badge--aging";
    case "other":
    default:
      return "badge";
  }
}

function matchesAuditSearch(entry: AuditLogEntryDto, normalizedQuery: string): boolean {
  if (!normalizedQuery) return true;
  const entityTarget = entry.record_id
    ? `${entry.entity_table}#${entry.record_id}`
    : entry.entity_table;
  const haystacks = [
    entry.action,
    entry.actor_token_id ?? "",
    entry.tool_name,
    entityTarget,
    entry.summary,
  ];
  return haystacks.some((value) => value.toLowerCase().includes(normalizedQuery));
}

export const AUDIT_PAGE_SIZE_OPTIONS = [25, 50, 100] as const;
export type AuditPageSize = (typeof AUDIT_PAGE_SIZE_OPTIONS)[number];
export const DEFAULT_AUDIT_PAGE_SIZE: AuditPageSize = 25;
export const MAX_AUDIT_LOG_LIMIT = 500;

export interface AuditLogTsvHeaders {
  timestamp: string;
  actor: string;
  action: string;
  target: string;
  summary: string;
}

export const DEFAULT_AUDIT_LOG_TSV_HEADERS: AuditLogTsvHeaders = {
  timestamp: "Timestamp",
  actor: "Actor",
  action: "Action",
  target: "Target",
  summary: "Summary",
};

function sanitizeAuditTsvCell(raw: string): string {
  const flat = raw.replace(/\r\n|[\t\r\n]/g, " ");
  const trimmed = flat.trimStart();
  if (!trimmed) {
    return flat;
  }
  const first = trimmed[0];
  if (first === "=" || first === "+" || first === "-" || first === "@") {
    return `'${flat}`;
  }
  return flat;
}

/**
 * Builds a formula-injection-safe TSV export from sanitized, non-secret audit log entries.
 * Only Timestamp, Actor, Action, Target, and Summary columns are included.
 */
export function buildAuditLogTsv(
  entries: readonly AuditLogEntryDto[],
  headers: AuditLogTsvHeaders = DEFAULT_AUDIT_LOG_TSV_HEADERS,
): string {
  const headerCells = [
    headers.timestamp,
    headers.actor,
    headers.action,
    headers.target,
    headers.summary,
  ].map(sanitizeAuditTsvCell);
  const rows = entries.map((entry) => {
    const target = entry.record_id
      ? `${entry.entity_table}#${entry.record_id}`
      : entry.entity_table;
    return [
      entry.recorded_at,
      entry.actor_token_id ?? "",
      entry.action,
      target,
      entry.summary,
    ].map(sanitizeAuditTsvCell);
  });
  return serializeTableToTsv(headerCells, rows);
}

export type SettingsBladeId =
  | "appearance"
  | "workflow"
  | "language"
  | "ledger-security"
  | "people"
  | "reminders"
  | "backup-export"
  | "ai-mcp"
  | "about";

interface SettingsBladeMeta {
  id: SettingsBladeId;
  labelKey: StaticMessageId;
  keywordsKey: StaticMessageId;
  testId: string;
}

interface SettingsBladeGroupMeta {
  id: string;
  labelKey: StaticMessageId;
  requiresUnlocked?: boolean;
  blades: readonly SettingsBladeMeta[];
}

export const SETTINGS_BLADE_KEYWORDS: Record<SettingsBladeId, readonly string[]> = {
  appearance: [
    "theme",
    "dark",
    "light",
    "oled",
    "oled-black",
    "grexa",
    "gentle-gecko",
    "black-knight",
    "diamond",
    "dreams",
    "paranoid",
    "red-velvet",
    "subspace",
    "tiefling",
    "vibes",
    "view mode",
    "boxes",
    "spreadsheet",
    "density",
    "compact",
    "spacious",
    "high contrast",
    "reduced motion",
    "accessibility",
    "sidebar counts",
    "mask amounts",
    "privacy",
    "reset",
    "defaults",
    "layout",
    "columns",
  ],
  workflow: [
    "start screen",
    "default status",
    "open",
    "closed",
    "date format",
    "iso",
    "clipboard",
    "auto-clear",
    "pin",
    "card number",
    "zero balances",
    "enter",
    "quick save",
    "confirm delete",
  ],
  language: [
    "language",
    "locale",
    "english",
    "thai",
    "system default",
    "translation",
    "region",
  ],
  "ledger-security": [
    "auto-lock",
    "autolock",
    "never",
    "idle",
    "timeout",
    "passphrase",
    "rekey",
    "currency",
    "reporting currency",
    "timezone",
    "time zone",
    "staleness",
    "fresh",
    "aging",
    "needs review",
    "business entities",
    "health check",
    "diagnostics",
    "audit log",
    "setup wizard",
    "lock book",
    "host",
    "hosted",
    "https",
    "tls",
    "reverse proxy",
    "server url",
    "connection",
  ],
  people: [
    "people",
    "household",
    "members",
    "owner",
    "owners",
    "person",
    "color",
    "swatch",
    "accent",
    "archive",
    "unarchive",
    "relationship",
  ],
  reminders: [
    "reminders",
    "alerts",
    "notifications",
    "desktop",
    "os notifications",
    "document expiry",
    "policy renewal",
    "warranty",
    "odometer",
    "miles",
    "promo rate",
    "signup bonus",
    "annual fee",
    "tax installment",
    "rate lock",
    "manual premium",
    "lead time",
  ],
  "backup-export": [
    "backup",
    "export",
    "csv",
    "encrypted",
    "argon2",
    "aes",
    "plaintext",
    "secrets",
    "server backup",
    "restore",
    "archive",
    "download",
  ],
  "ai-mcp": [
    "ai",
    "mcp",
    "model context protocol",
    "claude",
    "chatgpt",
    "gemini",
    "grok",
    "oauth",
    "pkce",
    "scopes",
    "tools",
    "resources",
    "prompts",
    "stdio",
    "streamable http",
    "remote",
    "tls",
    "bearer token",
    "endpoint",
  ],
  about: [
    "about",
    "version",
    "license",
    "gpl",
    "open source",
    "credits",
    "attributions",
    "runtime",
    "system info",
    "shortcuts",
    "support",
  ],
};

const SETTINGS_BLADE_GROUPS: readonly SettingsBladeGroupMeta[] = [
  {
    id: "preferences",
    labelKey: "settings-group-preferences",
    blades: [
      {
        id: "appearance",
        labelKey: "settings-blade-appearance",
        keywordsKey: "settings-blade-keywords-appearance",
        testId: "settings-blade-appearance",
      },
      {
        id: "workflow",
        labelKey: "settings-blade-workflow",
        keywordsKey: "settings-blade-keywords-workflow",
        testId: "settings-blade-workflow",
      },
      {
        id: "language",
        labelKey: "settings-blade-language",
        keywordsKey: "settings-blade-keywords-language",
        testId: "settings-blade-language",
      },
    ],
  },
  {
    id: "ledger",
    labelKey: "settings-group-ledger",
    requiresUnlocked: true,
    blades: [
      {
        id: "ledger-security",
        labelKey: "settings-blade-ledger-security",
        keywordsKey: "settings-blade-keywords-ledger-security",
        testId: "settings-blade-ledger-security",
      },
      {
        id: "people",
        labelKey: "settings-blade-people",
        keywordsKey: "settings-blade-keywords-people",
        testId: "settings-blade-people",
      },
      {
        id: "reminders",
        labelKey: "settings-blade-reminders",
        keywordsKey: "settings-blade-keywords-reminders",
        testId: "settings-blade-reminders",
      },
      {
        id: "backup-export",
        labelKey: "nav-backup-export",
        keywordsKey: "settings-blade-keywords-backup-export",
        testId: "settings-blade-backup-export",
      },
      {
        id: "ai-mcp",
        labelKey: "settings-blade-ai-mcp",
        keywordsKey: "settings-blade-keywords-ai-mcp",
        testId: "settings-blade-ai-mcp",
      },
    ],
  },
  {
    id: "info",
    labelKey: "settings-group-info",
    blades: [
      {
        id: "about",
        labelKey: "nav-about",
        keywordsKey: "settings-blade-keywords-about",
        testId: "settings-blade-about",
      },
    ],
  },
];

const IDLE_PRESETS = [1, 5, 10, 15, 30, 60] as const;

const FALLBACK_CURRENCIES = ["USD", "THB", "EUR", "GBP", "JPY", "CAD", "AUD", "SGD", "CHF"] as const;

const REMINDER_NUMERIC_DRAFT_KEYS = [
  "document_expiry_days",
  "policy_renewal_days",
  "warranty_days",
  "warranty_miles",
  "promo_rate_days",
  "signup_bonus_days",
  "annual_fee_days",
  "tax_installment_days",
  "rate_lock_days",
  "manual_premium_days",
] as const;

interface RemindersDraft {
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

function agendaSettingsToDraft(s: AgendaSettingsDto): RemindersDraft {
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

function parseNonNegInt(raw: string): number | null {
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const parsed = Number(trimmed);
  if (!Number.isSafeInteger(parsed) || parsed < 0) return null;
  return parsed;
}

function remindersDraftIsDirty(draft: RemindersDraft, loaded: AgendaSettingsDto): boolean {
  const baseline = agendaSettingsToDraft(loaded);
  for (const key of REMINDER_NUMERIC_DRAFT_KEYS) {
    if (draft[key].trim() !== baseline[key].trim()) {
      return true;
    }
  }
  return draft.notifications_enabled !== baseline.notifications_enabled;
}

function clampCurrencyScale(scale: number, currencyCode: string): number {
  if (Number.isInteger(scale) && scale >= 0 && scale <= 18) {
    return scale;
  }
  const fallback = defaultCurrencyScale(currencyCode);
  if (Number.isInteger(fallback) && fallback >= 0 && fallback <= 18) {
    return fallback;
  }
  return 2;
}

function resolveDensityPreviewScale(
  previewCurrency: string,
  currencies: readonly CurrencyDto[],
  unlocked: boolean,
  bookStatus: BookStatusDto | undefined,
): number {
  const listed = currencies.find((c) => c.code.toUpperCase() === previewCurrency)?.scale;
  if (typeof listed === "number") {
    return clampCurrencyScale(listed, previewCurrency);
  }
  if (
    unlocked &&
    bookStatus?.reporting_currency?.toUpperCase() === previewCurrency &&
    typeof bookStatus.reporting_scale === "number"
  ) {
    return clampCurrencyScale(bookStatus.reporting_scale, previewCurrency);
  }
  return clampCurrencyScale(defaultCurrencyScale(previewCurrency), previewCurrency);
}

function wholeUnitsToMinor(wholeUnits: number, scale: number): string {
  return (BigInt(wholeUnits) * 10n ** BigInt(scale)).toString();
}

export interface SettingsPageProps {
  client: CaiShenClient;
  settings: DeviceSettingsDto;
  onUpdateSettings: (next: DeviceSettingsDto) => void;
  unlocked: boolean;
  initialBlade?: SettingsBladeId;
  onBack: () => void;
  // Ledger context when unlocked
  bookStatus?: BookStatusDto;
  bookMode?: BookMode;
  today?: string;
  reportingCurrency?: string;
  currencies?: CurrencyDto[];
  people?: PersonDto[];
  accounts?: AccountRowDto[];
  agendaSettings?: AgendaSettingsDto;
  isReadOnlyMismatch?: boolean;
  lockEpoch?: number;
  sessionGenRef?: MutableRefObject<number>;
  exportableRegisters?: ExportableRegistersDto;
  onEnsureBackupDataLoaded?: () => Promise<void>;
  onEnsureAgendaLoaded?: () => Promise<void>;
  onBookSettingsUpdated?: (summary: BookSettingsSummaryDto) => Promise<void> | void;
  onAgendaSettingsUpdated?: () => Promise<void> | void;
  onPeopleUpdated?: () => Promise<void> | void;
  onLockBook?: () => void;
  onLaunchSetupWizard?: () => void;
  onLockedError?: () => void;
  onOpenShortcuts?: () => void;
}

const FALLBACK_MCP_INFO: McpInfoDto = {
  protocol_version: "2025-03-26",
  tool_count: 38,
  resource_count: 12,
  resource_template_count: 12,
  prompt_count: 12,
  remote_mcp_path: "/mcp",
  oauth_discovery_path: "/.well-known/oauth-protected-resource",
  default_scopes: ["ledger:read", "ledger:write"],
  opt_in_scopes: ["ledger:secrets", "ledger:delete", "ledger:admin"],
  stdio_command: "caishen mcp --book /path/to/household.caishen",
};

const MCP_COPY_FEEDBACK_MS = 1600;

const MCP_TOOLSET_PROFILES: readonly {
  readonly id: "core" | "daily" | "readonly";
  readonly toolCount: number;
  readonly descKey: StaticMessageId;
}[] = [
  { id: "core", toolCount: 38, descKey: "settings-mcp-table-core-desc" },
  { id: "daily", toolCount: 16, descKey: "settings-mcp-table-daily-desc" },
  { id: "readonly", toolCount: 14, descKey: "settings-mcp-table-readonly-desc" },
];

const MCP_SCOPE_DESC_KEYS: Record<string, StaticMessageId> = {
  "ledger:read": "settings-mcp-scope-read-desc",
  "ledger:write": "settings-mcp-scope-write-desc",
  "ledger:secrets": "settings-mcp-scope-secrets-desc",
  "ledger:delete": "settings-mcp-scope-delete-desc",
  "ledger:admin": "settings-mcp-scope-admin-desc",
};

async function copyText(text: string): Promise<boolean> {
  try {
    if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback below.
  }
  try {
    if (typeof document !== "undefined") {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.setAttribute("readonly", "");
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand("copy");
      document.body.removeChild(ta);
      return ok;
    }
  } catch {
    return false;
  }
  return false;
}

export const SettingsPage = memo(function SettingsPage({
  client,
  settings,
  onUpdateSettings,
  unlocked,
  initialBlade = "appearance",
  onBack,
  bookStatus,
  bookMode = "embedded",
  today = "",
  reportingCurrency = "USD",
  currencies = [],
  people,
  accounts,
  agendaSettings,
  isReadOnlyMismatch = false,
  lockEpoch = 0,
  sessionGenRef,
  exportableRegisters,
  onEnsureBackupDataLoaded,
  onEnsureAgendaLoaded,
  onBookSettingsUpdated,
  onAgendaSettingsUpdated,
  onPeopleUpdated,
  onLockBook,
  onLaunchSetupWizard,
  onLockedError,
  onOpenShortcuts,
}: SettingsPageProps) {
  const { t, locale, supportedLocales, setLocale, formatDate, formatInt, formatMoney, formatError } =
    useI18n();
  const [activeBlade, setActiveBlade] = useState<SettingsBladeId>(initialBlade);
  const [bladeSearchQuery, setBladeSearchQuery] = useState("");
  const [aboutSubView, setAboutSubView] = useState<AboutSubView>("about");
  const [aboutInfo, setAboutInfo] = useState<AboutInfoDto>(FALLBACK_ABOUT_INFO);
  const [mcpInfo, setMcpInfo] = useState<McpInfoDto>(FALLBACK_MCP_INFO);
  const [savedNoticeVisible, setSavedNoticeVisible] = useState(false);
  const [copiedTarget, setCopiedTarget] = useState<string | null>(null);
  const [mcpClientTab, setMcpClientTab] = useState<"claude" | "chatgpt" | "gemini" | "grok">(
    "claude",
  );
  const [ledgerBanner, setLedgerBanner] = useState<BannerMessage | null>(null);
  const [remindersBanner, setRemindersBanner] = useState<BannerMessage | null>(null);

  // Live editable Ledger & Security state
  const [bookCurrency, setBookCurrency] = useState<string>(
    bookStatus?.reporting_currency || reportingCurrency || "USD",
  );
  const [bookTimeZone, setBookTimeZone] = useState<string>(bookStatus?.time_zone || "UTC");
  const [bookIdleMinutes, setBookIdleMinutes] = useState<string>(
    String(bookStatus?.idle_minutes ?? 5),
  );
  const [bookFreshDays, setBookFreshDays] = useState<string>(
    String(bookStatus?.fresh_days ?? 14),
  );
  const [bookAgingDays, setBookAgingDays] = useState<string>(
    String(bookStatus?.aging_days ?? 30),
  );
  const [bookIncludeEntities, setBookIncludeEntities] = useState<boolean>(
    bookStatus?.include_entities ?? true,
  );
  const [bookSaveBusy, setBookSaveBusy] = useState(false);

  // Diagnostics: Health check + Audit log
  const [healthReport, setHealthReport] = useState<BookHealthReportDto | null>(null);
  const [healthBusy, setHealthBusy] = useState(false);
  const [healthTablesExpanded, setHealthTablesExpanded] = useState(false);
  const [healthShowEmptyTables, setHealthShowEmptyTables] = useState(false);
  const [healthTableSort, setHealthTableSort] = useState<"rows" | "name">("rows");
  const [auditEntries, setAuditEntries] = useState<AuditLogEntryDto[]>([]);
  const [auditBusy, setAuditBusy] = useState(false);
  const [auditLoaded, setAuditLoaded] = useState(false);
  const [auditCategoryFilter, setAuditCategoryFilter] = useState<"all" | AuditActionCategory>("all");
  const [auditSearchQuery, setAuditSearchQuery] = useState("");
  const [auditPageSize, setAuditPageSize] = useState<AuditPageSize>(DEFAULT_AUDIT_PAGE_SIZE);
  const [auditLimit, setAuditLimit] = useState<number>(DEFAULT_AUDIT_PAGE_SIZE);
  const [auditCopied, setAuditCopied] = useState(false);
  const auditSearchInputRef = useRef<HTMLInputElement | null>(null);
  const auditLimitRef = useRef<number>(DEFAULT_AUDIT_PAGE_SIZE);
  const auditCopyTimerRef = useRef<number | null>(null);

  // Live editable Reminders & Alerts (AgendaSettings) state
  const [loadedAgendaSettings, setLoadedAgendaSettings] = useState<AgendaSettingsDto>(
    agendaSettings ?? DEFAULT_AGENDA_SETTINGS,
  );
  const [remindersDraft, setRemindersDraft] = useState<RemindersDraft>(() =>
    agendaSettingsToDraft(agendaSettings ?? DEFAULT_AGENDA_SETTINGS),
  );
  const [remindersBusy, setRemindersBusy] = useState(false);

  // Workflow clipboard seconds local input
  const [clipboardSecondsDraft, setClipboardSecondsDraft] = useState<string>(() =>
    String(normalizeClipboardClearSeconds(settings.clipboard_clear_seconds)),
  );
  const [resetLayoutConfirmOpen, setResetLayoutConfirmOpen] = useState(false);

  const themeGridRef = useRef<HTMLDivElement | null>(null);
  const bladeSearchInputRef = useRef<HTMLInputElement | null>(null);
  const bladeButtonRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const resetLayoutTriggerRef = useRef<HTMLButtonElement | null>(null);
  const savedTimerRef = useRef<number | null>(null);
  const copyTimerRef = useRef<number | null>(null);
  const mountedRef = useRef(true);
  const lockEpochRef = useRef(lockEpoch);
  lockEpochRef.current = lockEpoch;
  const { pushToast } = useToast();

  const { handleError: handleLedgerError } = useScreenActions({
    client,
    onLockedError: onLockedError ?? (() => {}),
    onBanner: setLedgerBanner,
  });
  const { handleError: handleRemindersError } = useScreenActions({
    client,
    onLockedError: onLockedError ?? (() => {}),
    onBanner: setRemindersBanner,
  });

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (auditCopyTimerRef.current !== null) {
        window.clearTimeout(auditCopyTimerRef.current);
        auditCopyTimerRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    setActiveBlade(initialBlade);
    if (initialBlade === "about") {
      setAboutSubView("about");
    }
  }, [initialBlade]);

  useLayoutEffect(() => {
    setResetLayoutConfirmOpen(false);
    setBladeSearchQuery("");
    setHealthReport(null);
    setHealthTablesExpanded(false);
    setHealthShowEmptyTables(false);
    setHealthTableSort("rows");
    setHealthBusy(false);
    setAuditEntries([]);
    setAuditLoaded(false);
    setAuditBusy(false);
    setAuditCategoryFilter("all");
    setAuditSearchQuery("");
    setAuditPageSize(DEFAULT_AUDIT_PAGE_SIZE);
    setAuditLimit(DEFAULT_AUDIT_PAGE_SIZE);
    auditLimitRef.current = DEFAULT_AUDIT_PAGE_SIZE;
    if (auditCopyTimerRef.current !== null) {
      window.clearTimeout(auditCopyTimerRef.current);
      auditCopyTimerRef.current = null;
    }
    setAuditCopied(false);
    setLedgerBanner(null);
    setRemindersBanner(null);
    setLoadedAgendaSettings(agendaSettings ?? DEFAULT_AGENDA_SETTINGS);
    setRemindersDraft(agendaSettingsToDraft(agendaSettings ?? DEFAULT_AGENDA_SETTINGS));
    if (savedTimerRef.current !== null) {
      window.clearTimeout(savedTimerRef.current);
      savedTimerRef.current = null;
    }
    setSavedNoticeVisible(false);
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = null;
    }
    setCopiedTarget(null);
  }, [lockEpoch]);

  useEffect(() => {
    if (activeBlade !== "appearance") {
      setResetLayoutConfirmOpen(false);
    }
  }, [activeBlade]);

  useEffect(() => {
    if (!resetLayoutConfirmOpen || typeof window === "undefined") {
      return;
    }
    const handleKeyDown = (e: globalThis.KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        setResetLayoutConfirmOpen(false);
        resetLayoutTriggerRef.current?.focus();
      }
    };
    window.addEventListener("keydown", handleKeyDown, true);
    return () => {
      window.removeEventListener("keydown", handleKeyDown, true);
    };
  }, [resetLayoutConfirmOpen]);

  useEffect(() => {
    setClipboardSecondsDraft(
      String(normalizeClipboardClearSeconds(settings.clipboard_clear_seconds)),
    );
  }, [settings.clipboard_clear_seconds]);

  useEffect(() => {
    setBookCurrency(bookStatus?.reporting_currency || reportingCurrency || "USD");
    if (bookStatus?.time_zone) {
      setBookTimeZone(bookStatus.time_zone);
    }
    if (bookStatus?.idle_minutes != null && bookStatus.idle_minutes >= 0) {
      setBookIdleMinutes(String(bookStatus.idle_minutes));
    }
    if (bookStatus?.fresh_days != null) {
      setBookFreshDays(String(bookStatus.fresh_days));
    }
    if (bookStatus?.aging_days != null) {
      setBookAgingDays(String(bookStatus.aging_days));
    }
    if (bookStatus?.include_entities != null) {
      setBookIncludeEntities(bookStatus.include_entities);
    }
  }, [
    bookStatus?.aging_days,
    bookStatus?.fresh_days,
    bookStatus?.idle_minutes,
    bookStatus?.include_entities,
    bookStatus?.reporting_currency,
    bookStatus?.time_zone,
    reportingCurrency,
  ]);

  useEffect(() => {
    if (agendaSettings) {
      setLoadedAgendaSettings(agendaSettings);
      setRemindersDraft(agendaSettingsToDraft(agendaSettings));
    }
  }, [agendaSettings]);

  // If book locks while viewing an unlocked-only blade, move safely to appearance.
  useEffect(() => {
    if (
      !unlocked &&
      (activeBlade === "ledger-security" ||
        activeBlade === "people" ||
        activeBlade === "reminders" ||
        activeBlade === "backup-export" ||
        activeBlade === "ai-mcp")
    ) {
      setActiveBlade("appearance");
    }
  }, [unlocked, activeBlade]);

  const auditCategoryCounts = useMemo(() => {
    const counts: Record<AuditActionCategory, number> = {
      create: 0,
      update: 0,
      delete: 0,
      security: 0,
      other: 0,
    };
    for (const entry of auditEntries) {
      counts[classifyAuditAction(entry.action)] += 1;
    }
    return counts;
  }, [auditEntries]);

  const filteredAuditEntries = useMemo(() => {
    const query = auditSearchQuery.trim().toLowerCase();
    return auditEntries.filter((entry) => {
      if (auditCategoryFilter !== "all" && classifyAuditAction(entry.action) !== auditCategoryFilter) {
        return false;
      }
      return matchesAuditSearch(entry, query);
    });
  }, [auditEntries, auditCategoryFilter, auditSearchQuery]);

  const hasActiveAuditFilter =
    auditCategoryFilter !== "all" || auditSearchQuery.trim().length > 0;

  const auditLoadMoreStep = Math.min(
    auditPageSize,
    Math.max(0, MAX_AUDIT_LOG_LIMIT - auditLimit),
  );
  const hasMoreAuditRows =
    auditLoaded && auditEntries.length >= auditLimit && auditLoadMoreStep > 0;

  // Load recent audit log when opening Ledger & Security blade.
  const loadAuditLog = useCallback(
    async (limitOverride?: number) => {
      const epochAtStart = lockEpochRef.current;
      const effectiveLimit = limitOverride ?? auditLimitRef.current;
      setAuditBusy(true);
      try {
        const entries = await client.listAuditLog({ limit: effectiveLimit });
        if (!mountedRef.current || lockEpochRef.current !== epochAtStart) {
          return;
        }
        setAuditEntries(entries);
        setAuditLoaded(true);
      } catch (err) {
        if (!mountedRef.current || lockEpochRef.current !== epochAtStart) {
          return;
        }
        handleLedgerError(err);
      } finally {
        if (mountedRef.current && lockEpochRef.current === epochAtStart) {
          setAuditBusy(false);
        }
      }
    },
    [client, handleLedgerError],
  );

  const handleAuditPageSizeChange = useCallback(
    (nextSize: AuditPageSize) => {
      setAuditPageSize(nextSize);
      setAuditLimit(nextSize);
      auditLimitRef.current = nextSize;
      void loadAuditLog(nextSize);
    },
    [loadAuditLog],
  );

  const handleAuditLoadMore = useCallback(() => {
    const nextLimit = Math.min(auditLimitRef.current + auditPageSize, MAX_AUDIT_LOG_LIMIT);
    if (nextLimit <= auditLimitRef.current) {
      return;
    }
    setAuditLimit(nextLimit);
    auditLimitRef.current = nextLimit;
    void loadAuditLog(nextLimit);
  }, [auditPageSize, loadAuditLog]);

  const handleCopyAuditTsv = useCallback(async () => {
    if (filteredAuditEntries.length === 0) {
      return;
    }
    const epochAtStart = lockEpochRef.current;
    const tsv = buildAuditLogTsv(filteredAuditEntries, {
      timestamp: t("settings-audit-tsv-timestamp"),
      actor: t("settings-audit-tsv-actor"),
      action: t("settings-audit-action"),
      target: t("settings-audit-tsv-target"),
      summary: t("settings-audit-summary"),
    });
    const ok = await copyPlainText(tsv);
    if (!mountedRef.current || lockEpochRef.current !== epochAtStart || !ok) {
      return;
    }
    pushToast({
      kind: "success",
      text: t("settings-audit-copy-tsv-toast", { count: filteredAuditEntries.length }),
    });
    setAuditCopied(true);
    if (auditCopyTimerRef.current !== null) {
      window.clearTimeout(auditCopyTimerRef.current);
    }
    auditCopyTimerRef.current = window.setTimeout(() => {
      auditCopyTimerRef.current = null;
      if (mountedRef.current && lockEpochRef.current === epochAtStart) {
        setAuditCopied(false);
      }
    }, 2500);
  }, [filteredAuditEntries, pushToast, t]);

  useEffect(() => {
    if (unlocked && activeBlade === "ledger-security" && !auditLoaded && !auditBusy) {
      void loadAuditLog();
    }
  }, [unlocked, activeBlade, auditLoaded, auditBusy, loadAuditLog]);

  // Load latest agenda settings when opening Reminders blade.
  useEffect(() => {
    if (!unlocked || activeBlade !== "reminders") {
      return;
    }
    let cancelled = false;
    const epochAtStart = lockEpochRef.current;
    void onEnsureAgendaLoaded?.();
    void client
      .getAgendaSettings()
      .then((loaded) => {
        if (cancelled || lockEpochRef.current !== epochAtStart) {
          return;
        }
        setLoadedAgendaSettings(loaded);
        setRemindersDraft(agendaSettingsToDraft(loaded));
      })
      .catch(() => {
        // Keep current loaded/prop settings.
      });
    return () => {
      cancelled = true;
    };
  }, [unlocked, activeBlade, client, onEnsureAgendaLoaded]);

  // Fetch About metadata (available locked or unlocked).
  useEffect(() => {
    let cancelled = false;
    void client
      .getAboutInfo()
      .then((loaded) => {
        if (!cancelled) {
          setAboutInfo(loaded);
        }
      })
      .catch(() => {
        // Keep built-in fallback metadata.
      });
    return () => {
      cancelled = true;
    };
  }, [client]);

  // Fetch MCP info when AI & MCP blade is active.
  useEffect(() => {
    if (!unlocked || activeBlade !== "ai-mcp") {
      return;
    }
    let cancelled = false;
    void client
      .getMcpInfo()
      .then((loaded) => {
        if (!cancelled) {
          setMcpInfo(loaded);
        }
      })
      .catch(() => {
        // Keep built-in fallback metadata.
      });
    return () => {
      cancelled = true;
    };
  }, [unlocked, activeBlade, client]);

  // Lazy-load exportable registers when opening Backup & Export blade inside Settings.
  useEffect(() => {
    if (unlocked && activeBlade === "backup-export") {
      void onEnsureBackupDataLoaded?.();
    }
  }, [unlocked, activeBlade, onEnsureBackupDataLoaded]);

  useEffect(() => {
    return () => {
      if (savedTimerRef.current !== null) {
        window.clearTimeout(savedTimerRef.current);
      }
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const flashSaved = useCallback(() => {
    setSavedNoticeVisible(true);
    if (savedTimerRef.current !== null) {
      window.clearTimeout(savedTimerRef.current);
    }
    savedTimerRef.current = window.setTimeout(() => {
      setSavedNoticeVisible(false);
      savedTimerRef.current = null;
    }, 1500);
  }, []);

  const updateDeviceSetting = useCallback(
    (patch: Partial<DeviceSettingsDto>) => {
      if (patch.language !== undefined) {
        setLocale(resolveLocale(patch.language));
      }
      onUpdateSettings({ ...settings, ...patch });
      flashSaved();
    },
    [flashSaved, onUpdateSettings, setLocale, settings],
  );

  const handleConfirmResetViewLayout = useCallback(() => {
    const nextSettings = buildResetViewLayoutSettings(settings);
    onUpdateSettings(nextSettings);
    clearViewLayoutStorage();
    try {
      if (typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent(VIEW_LAYOUT_RESET_EVENT));
      }
    } catch {
      // Ignore event dispatch errors in restricted environments.
    }
    setResetLayoutConfirmOpen(false);
    flashSaved();
    pushToast({
      kind: "success",
      text: t("settings-reset-layout-toast"),
    });
  }, [flashSaved, onUpdateSettings, pushToast, settings, t]);

  const handleCopySnippet = async (key: string, text: string, targetLabel: string) => {
    const epochAtStart = lockEpochRef.current;
    const ok = await copyText(text);
    if (!mountedRef.current || lockEpochRef.current !== epochAtStart) {
      return;
    }
    if (ok) {
      setCopiedTarget(key);
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(() => {
        copyTimerRef.current = null;
        if (!mountedRef.current || lockEpochRef.current !== epochAtStart) {
          return;
        }
        setCopiedTarget(null);
      }, MCP_COPY_FEEDBACK_MS);
      pushToast({
        kind: "success",
        text: t("settings-mcp-copy-toast", { target: targetLabel }),
      });
    } else {
      pushToast({
        kind: "error",
        text: t("settings-mcp-copy-error-toast"),
      });
    }
  };

  const selectedLanguageValue = settings.language === "system" ? "system" : locale;

  const handleThemeSwatchKeyDown = (index: number, e: KeyboardEvent<HTMLButtonElement>) => {
    const total = GREXA_THEMES.length;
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
    const cards = themeGridRef.current?.querySelectorAll<HTMLButtonElement>(".theme-card");
    cards?.[nextIndex]?.focus();
  };

  const stdioConfigJson = useMemo(() => {
    const hostedTarget = (mcpInfo.hosted_url || bookStatus?.host_url || "").trim();
    const isExplicitlyEmbedded =
      bookStatus?.mode === "embedded" ||
      (bookStatus?.mode === undefined &&
        bookMode === "embedded" &&
        Boolean(bookStatus?.path?.trim()));
    const useRemoteStdio =
      bookMode === "hosted" ||
      bookStatus?.mode === "hosted" ||
      (!isExplicitlyEmbedded &&
        (hostedTarget.length > 0 || Boolean(mcpInfo.remote_mcp_url)));
    if (useRemoteStdio) {
      const urlArg = hostedTarget || "https://ledger.example.com:8443";
      return JSON.stringify(
        {
          mcpServers: {
            caishen: {
              command: "caishen",
              args: ["mcp", "--url", urlArg],
              env: {
                CAISHEN_TOKEN_FILE: "/path/to/caishen-token.txt",
                CAISHEN_CERT_FILE: "/path/to/caishen-ca.pem",
              },
            },
          },
        },
        null,
        2,
      );
    }
    const bookArg = bookStatus?.path || "/path/to/household.caishen";
    return JSON.stringify(
      {
        mcpServers: {
          caishen: {
            command: "caishen",
            args: ["mcp", "--book", bookArg],
            env: {
              CAISHEN_PASSPHRASE_FILE: "/path/to/caishen-passphrase.txt",
            },
          },
        },
      },
      null,
      2,
    );
  }, [
    bookMode,
    bookStatus?.host_url,
    bookStatus?.mode,
    bookStatus?.path,
    mcpInfo.hosted_url,
    mcpInfo.remote_mcp_url,
  ]);

  const remoteBaseUrl = useMemo(() => {
    if (mcpInfo.remote_mcp_url) {
      const pathSuffix = mcpInfo.remote_mcp_path || "/mcp";
      if (mcpInfo.remote_mcp_url.endsWith(pathSuffix)) {
        return mcpInfo.remote_mcp_url.slice(0, -pathSuffix.length).replace(/\/+$/, "");
      }
      return mcpInfo.remote_mcp_url.replace(/\/+$/, "");
    }
    const base = mcpInfo.hosted_url || bookStatus?.host_url || "https://ledger.example.com:8443";
    return base.replace(/\/+$/, "");
  }, [bookStatus?.host_url, mcpInfo.hosted_url, mcpInfo.remote_mcp_path, mcpInfo.remote_mcp_url]);

  const remoteEndpointUrl = useMemo(() => {
    if (mcpInfo.remote_mcp_url) {
      return mcpInfo.remote_mcp_url;
    }
    return `${remoteBaseUrl}${mcpInfo.remote_mcp_path || "/mcp"}`;
  }, [mcpInfo.remote_mcp_path, mcpInfo.remote_mcp_url, remoteBaseUrl]);

  const oauthDiscoveryUrl = useMemo(() => {
    const discPath = mcpInfo.oauth_discovery_path || "/.well-known/oauth-protected-resource";
    return `${remoteBaseUrl}${discPath.startsWith("/") ? discPath : `/${discPath}`}`;
  }, [mcpInfo.oauth_discovery_path, remoteBaseUrl]);

  const remoteConfigJson = useMemo(
    () =>
      JSON.stringify(
        {
          mcpServers: {
            "caishen-remote": {
              url: remoteEndpointUrl,
              headers: {
                Authorization: "Bearer YOUR_CAISHEN_HOST_TOKEN",
              },
            },
          },
        },
        null,
        2,
      ),
    [remoteEndpointUrl],
  );

  const clientSnippetJson = useMemo(() => {
    if (mcpClientTab === "claude") {
      return stdioConfigJson;
    }
    if (mcpClientTab === "chatgpt") {
      return JSON.stringify(
        {
          name: "CaiShen",
          mcp_server_url: remoteEndpointUrl,
          oauth_discovery_url: oauthDiscoveryUrl,
          default_scopes: mcpInfo.default_scopes ?? ["ledger:read", "ledger:write"],
        },
        null,
        2,
      );
    }
    if (mcpClientTab === "gemini") {
      return JSON.stringify(
        {
          mcpServers: {
            caishen: {
              httpUrl: remoteEndpointUrl,
              headers: {
                Authorization: "Bearer YOUR_CAISHEN_HOST_TOKEN",
              },
            },
          },
        },
        null,
        2,
      );
    }
    return JSON.stringify(
      {
        mcpServers: {
          caishen: {
            transport: "streamable-http",
            url: remoteEndpointUrl,
            oauthDiscovery: oauthDiscoveryUrl,
          },
        },
      },
      null,
      2,
    );
  }, [
    mcpClientTab,
    mcpInfo.default_scopes,
    oauthDiscoveryUrl,
    remoteEndpointUrl,
    stdioConfigJson,
  ]);

  const availableCurrencies = useMemo(() => {
    const codes = new Set<string>();
    for (const c of currencies) {
      if (c.code) codes.add(c.code.toUpperCase());
    }
    if (bookCurrency) codes.add(bookCurrency.toUpperCase());
    if (reportingCurrency) codes.add(reportingCurrency.toUpperCase());
    if (codes.size === 0) {
      for (const code of FALLBACK_CURRENCIES) codes.add(code);
    }
    return Array.from(codes).sort();
  }, [bookCurrency, currencies, reportingCurrency]);

  const availableTimeZones = useMemo(
    () => buildTimeZoneOptions([bookTimeZone, bookStatus?.time_zone]),
    [bookStatus?.time_zone, bookTimeZone],
  );

  const handleSaveBookSettings = async (e: FormEvent) => {
    e.preventDefault();
    const idleNum = parseNonNegInt(bookIdleMinutes);
    const freshNum = parseNonNegInt(bookFreshDays);
    const agingNum = parseNonNegInt(bookAgingDays);
    if (
      idleNum === null ||
      idleNum < 0 ||
      idleNum > 1440 ||
      freshNum === null ||
      freshNum < 1 ||
      agingNum === null ||
      agingNum < freshNum
    ) {
      setLedgerBanner({ kind: "error", text: formatError("invalid_constraint") });
      return;
    }
    setBookSaveBusy(true);
    setLedgerBanner(null);
    try {
      const summary = await client.updateBookSettings({
        reporting_currency: bookCurrency.trim().toUpperCase(),
        time_zone: bookTimeZone.trim() || "UTC",
        idle_minutes: idleNum,
        fresh_days: freshNum,
        aging_days: agingNum,
        include_entities: bookIncludeEntities,
      });
      await onBookSettingsUpdated?.(summary);
      flashSaved();
      setLedgerBanner({ kind: "success", text: t("settings-ledger-saved") });
      void loadAuditLog();
    } catch (err) {
      handleLedgerError(err);
    } finally {
      setBookSaveBusy(false);
    }
  };

  const handleRunHealthCheck = async () => {
    const epochAtStart = lockEpochRef.current;
    setHealthBusy(true);
    setLedgerBanner(null);
    try {
      const report = await client.bookHealthCheck();
      if (!mountedRef.current || lockEpochRef.current !== epochAtStart) {
        return;
      }
      setHealthReport(report);
      const issueCount =
        report.check_issues.length +
        (report.internal_tables_ok ? 0 : 1) +
        (report.dropped_corrupt_runs.length > 0 ? 1 : 0);
      const isHealthy = report.healthy && issueCount === 0;
      if (isHealthy) {
        pushToast({
          kind: "success",
          text: t("settings-health-toast-healthy", {
            version: report.schema_version,
            rows: formatInt(report.total_rows),
          }),
        });
      } else {
        pushToast({
          kind: "warning",
          text: t("settings-health-toast-issues", {
            count: Math.max(issueCount, 1),
          }),
        });
      }
    } catch (err) {
      if (!mountedRef.current || lockEpochRef.current !== epochAtStart) {
        return;
      }
      handleLedgerError(err);
    } finally {
      if (mountedRef.current && lockEpochRef.current === epochAtStart) {
        setHealthBusy(false);
      }
    }
  };

  const healthSummary = useMemo(() => {
    if (!healthReport) {
      return null;
    }
    const issues: string[] = [...healthReport.check_issues];
    if (!healthReport.internal_tables_ok) {
      issues.push(t("settings-health-internal-tables-issue"));
    }
    if (healthReport.dropped_corrupt_runs.length > 0) {
      issues.push(
        t("settings-health-corrupt-runs-issue", {
          count: healthReport.dropped_corrupt_runs.length,
          runs: healthReport.dropped_corrupt_runs.join(", "),
        }),
      );
    }
    const isHealthy = healthReport.healthy && issues.length === 0;
    const badgeClass = isHealthy
      ? "badge badge--fresh"
      : !healthReport.healthy || healthReport.dropped_corrupt_runs.length > 0
        ? "badge badge--stale"
        : "badge badge--aging";
    const totalTables = healthReport.table_row_counts.length;
    const emptyTablesCount = healthReport.table_row_counts.filter(([, rows]) => rows === 0).length;
    const nonEmptyTablesCount = totalTables - emptyTablesCount;
    const maxRows = Math.max(
      1,
      ...healthReport.table_row_counts.map(([, rows]) => rows),
    );
    const filteredTables =
      emptyTablesCount > 0 && nonEmptyTablesCount > 0 && !healthShowEmptyTables
        ? healthReport.table_row_counts.filter(([, rows]) => rows > 0)
        : [...healthReport.table_row_counts];
    filteredTables.sort((a, b) =>
      healthTableSort === "rows"
        ? b[1] - a[1] || a[0].localeCompare(b[0])
        : a[0].localeCompare(b[0]),
    );
    const schemaLabel =
      healthReport.schema_version === healthReport.expected_schema_version
        ? `v${healthReport.schema_version}`
        : `v${healthReport.schema_version} / v${healthReport.expected_schema_version}`;

    return {
      issues,
      isHealthy,
      badgeClass,
      totalTables,
      emptyTablesCount,
      nonEmptyTablesCount,
      maxRows,
      visibleTables: filteredTables,
      schemaLabel,
    };
  }, [healthReport, healthShowEmptyTables, healthTableSort, t]);

  const handleSaveReminders = async (e: FormEvent) => {
    e.preventDefault();
    const documentExpiryDays = parseNonNegInt(remindersDraft.document_expiry_days);
    const policyRenewalDays = parseNonNegInt(remindersDraft.policy_renewal_days);
    const warrantyDays = parseNonNegInt(remindersDraft.warranty_days);
    const warrantyMiles = parseNonNegInt(remindersDraft.warranty_miles);
    const promoRateDays = parseNonNegInt(remindersDraft.promo_rate_days);
    const signupBonusDays = parseNonNegInt(remindersDraft.signup_bonus_days);
    const annualFeeDays = parseNonNegInt(remindersDraft.annual_fee_days);
    const taxInstallmentDays = parseNonNegInt(remindersDraft.tax_installment_days);
    const rateLockDays = parseNonNegInt(remindersDraft.rate_lock_days);
    const manualPremiumDays = parseNonNegInt(remindersDraft.manual_premium_days);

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
      setRemindersBanner({ kind: "error", text: t("ag-settings-invalid-number") });
      return;
    }

    setRemindersBusy(true);
    setRemindersBanner(null);
    try {
      const saved = await client.updateAgendaSettings({
        expected_version: loadedAgendaSettings.version,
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
        notifications_enabled: remindersDraft.notifications_enabled,
      });
      setLoadedAgendaSettings(saved);
      setRemindersDraft(agendaSettingsToDraft(saved));
      await onAgendaSettingsUpdated?.();
      flashSaved();
      setRemindersBanner({ kind: "success", text: t("ag-settings-saved") });
    } catch (err) {
      handleRemindersError(err);
    } finally {
      setRemindersBusy(false);
    }
  };

  const handleSelectBlade = (blade: SettingsBladeId) => {
    setActiveBlade(blade);
    if (blade === "about") {
      setAboutSubView("about");
    }
  };

  const trimmedBladeQuery = bladeSearchQuery.trim().toLowerCase();

  const filteredBladeGroups = useMemo(() => {
    const tokens = trimmedBladeQuery ? trimmedBladeQuery.split(/\s+/).filter(Boolean) : [];
    return SETTINGS_BLADE_GROUPS.filter((group) => !group.requiresUnlocked || unlocked)
      .map((group) => {
        const groupLabel = t(group.labelKey);
        const matchedBlades = group.blades
          .map((blade) => {
            const title = t(blade.labelKey);
            if (tokens.length === 0) {
              return { blade, title, matchedHint: null as string | null };
            }
            const localizedKeywords = t(blade.keywordsKey)
              .split(",")
              .map((kw) => kw.trim())
              .filter(Boolean);
            const englishKeywords = SETTINGS_BLADE_KEYWORDS[blade.id];
            const haystack = [title, groupLabel, ...localizedKeywords, ...englishKeywords]
              .join(" ")
              .toLowerCase();
            const matchesAll = tokens.every((tok) => haystack.includes(tok));
            if (!matchesAll) {
              return null;
            }
            const titleLower = title.toLowerCase();
            const matchedDirectlyInTitle = tokens.every((tok) => titleLower.includes(tok));
            let matchedHint: string | null = null;
            if (!matchedDirectlyInTitle) {
              const allKeywords = [...localizedKeywords, ...englishKeywords];
              matchedHint =
                allKeywords.find((kw) => kw.toLowerCase().includes(trimmedBladeQuery)) ??
                allKeywords.find((kw) => tokens.some((tok) => kw.toLowerCase().includes(tok))) ??
                null;
            }
            return { blade, title, matchedHint };
          })
          .filter((entry): entry is NonNullable<typeof entry> => entry !== null);

        return {
          id: group.id,
          label: groupLabel,
          blades: matchedBlades,
        };
      })
      .filter((group) => group.blades.length > 0);
  }, [trimmedBladeQuery, unlocked, t]);

  const flatMatchedBlades = useMemo(
    () => filteredBladeGroups.flatMap((group) => group.blades),
    [filteredBladeGroups],
  );

  const bladeIndexById = useMemo(() => {
    const map = new Map<string, number>();
    flatMatchedBlades.forEach((entry, index) => {
      map.set(entry.blade.id, index);
    });
    return map;
  }, [flatMatchedBlades]);

  const remindersDirty = useMemo(
    () => remindersDraftIsDirty(remindersDraft, loadedAgendaSettings),
    [loadedAgendaSettings, remindersDraft],
  );

  const handleBladeSearchKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Escape") {
      if (bladeSearchQuery.length > 0) {
        e.preventDefault();
        e.stopPropagation();
        setBladeSearchQuery("");
      }
      return;
    }
    if (e.key === "ArrowDown") {
      if (flatMatchedBlades.length > 0) {
        e.preventDefault();
        bladeButtonRefs.current[0]?.focus();
      }
      return;
    }
    if (e.key === "ArrowUp") {
      if (flatMatchedBlades.length > 0) {
        e.preventDefault();
        bladeButtonRefs.current[flatMatchedBlades.length - 1]?.focus();
      }
      return;
    }
    if (e.key === "Enter") {
      const firstMatch = flatMatchedBlades[0];
      if (firstMatch) {
        e.preventDefault();
        handleSelectBlade(firstMatch.blade.id);
      }
    }
  };

  const handleBladeItemKeyDown = (index: number, e: KeyboardEvent<HTMLButtonElement>) => {
    const count = flatMatchedBlades.length;
    if (e.key === "ArrowDown") {
      if (count > 0) {
        e.preventDefault();
        bladeButtonRefs.current[(index + 1) % count]?.focus();
      }
      return;
    }
    if (e.key === "ArrowUp") {
      if (count > 0) {
        e.preventDefault();
        bladeButtonRefs.current[(index - 1 + count) % count]?.focus();
      }
      return;
    }
    if (e.key === "Escape" && bladeSearchQuery.length > 0) {
      e.preventDefault();
      e.stopPropagation();
      setBladeSearchQuery("");
      bladeSearchInputRef.current?.focus();
    }
  };

  const handleClearBladeSearch = () => {
    setBladeSearchQuery("");
    bladeSearchInputRef.current?.focus();
  };

  return (
    <div className="settings-shell" data-testid="settings-page">
      <aside className="settings-sidebar" aria-label={t("settings-nav-label")}>
        <div className="settings-sidebar-top">
          <div className="brand-lockup settings-brand-lockup">
            <img
              src={caishenIconUrl}
              alt=""
              aria-hidden="true"
              width={24}
              height={24}
              className="brand-emblem"
            />
            <div className="brand-copy">
              <strong className="settings-brand-title">{t("nav-settings")}</strong>
              <span className="field-hint">{t("app-name")}</span>
            </div>
          </div>
          <div className="settings-search-wrap">
            <svg
              className="settings-search-icon"
              width="14"
              height="14"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.1"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <circle cx="11" cy="11" r="8" />
              <line x1="21" y1="21" x2="16.65" y2="16.65" />
            </svg>
            <input
              ref={bladeSearchInputRef}
              type="text"
              className="settings-search-input"
              data-testid="settings-blade-search"
              data-screen-filter-input="true"
              value={bladeSearchQuery}
              placeholder={t("settings-search-placeholder")}
              aria-label={t("settings-search-placeholder")}
              onChange={(e) => setBladeSearchQuery(e.target.value)}
              onKeyDown={handleBladeSearchKeyDown}
            />
            {bladeSearchQuery.length > 0 && (
              <button
                type="button"
                className="settings-search-clear"
                data-testid="settings-blade-search-clear"
                aria-label={t("settings-search-clear")}
                onClick={handleClearBladeSearch}
              >
                ×
              </button>
            )}
          </div>
        </div>

        <nav className="settings-blade-nav" aria-label={t("settings-nav-label")}>
          {filteredBladeGroups.length === 0 ? (
            <div
              className="settings-search-empty"
              role="status"
              data-testid="settings-search-empty"
            >
              <p>{t("settings-search-empty")}</p>
              <button
                type="button"
                className="btn-sm"
                data-testid="settings-search-reset-btn"
                onClick={handleClearBladeSearch}
              >
                {t("settings-search-reset")}
              </button>
            </div>
          ) : (
            filteredBladeGroups.map((group) => (
              <div key={group.id} className="settings-blade-group">
                <div className="settings-blade-group-label">{group.label}</div>
                {group.blades.map(({ blade, title, matchedHint }) => {
                  const bladeIndex = bladeIndexById.get(blade.id) ?? 0;
                  return (
                    <button
                      key={blade.id}
                      type="button"
                      className="settings-blade-item"
                      aria-current={activeBlade === blade.id ? "page" : undefined}
                      data-testid={blade.testId}
                      ref={(el) => {
                        bladeButtonRefs.current[bladeIndex] = el;
                      }}
                      onClick={() => handleSelectBlade(blade.id)}
                      onKeyDown={(e) => handleBladeItemKeyDown(bladeIndex, e)}
                    >
                    <span className="settings-blade-item-body">
                      <span>{title}</span>
                      {matchedHint && (
                        <span
                          className="settings-blade-match-hint"
                          data-testid={`settings-blade-match-${blade.id}`}
                        >
                          {matchedHint}
                        </span>
                      )}
                    </span>
                    </button>
                  );
                })}
              </div>
            ))
          )}
        </nav>

        <div className="settings-sidebar-footer">
          <span className="about-pill mono-num" data-testid="settings-version-pill">
            v{aboutInfo.version}
          </span>
        </div>
      </aside>

      <main className="settings-main">
        <header className="settings-topbar" data-testid="settings-topbar">
          <div className="topbar-actions">
            <button
              type="button"
              className="settings-back-btn"
              data-testid="settings-back-btn"
              onClick={onBack}
            >
              <svg
                width="14"
                height="14"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.1"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <line x1="19" y1="12" x2="5" y2="12" />
                <polyline points="12 19 5 12 12 5" />
              </svg>
              <span>{unlocked ? t("settings-back-to-ledger") : t("settings-back")}</span>
            </button>
          </div>
        </header>
        {activeBlade === "appearance" && (
          <div className="settings-subpage" data-testid="settings-panel-appearance">
            <header className="settings-pane-header">
              <div className="settings-pane-header-left">
                <h2 className="settings-pane-title">{t("settings-blade-appearance")}</h2>
                <p className="settings-pane-subtitle">{t("settings-subtitle")}</p>
              </div>
              {savedNoticeVisible && (
                <span className="settings-saved-pill" role="status" data-testid="settings-saved-pill">
                  {t("settings-saved")}
                </span>
              )}
            </header>

            <div className="settings-pane-scroll">
              <section className="settings-card" data-testid="settings-view-mode-card">
                <div className="row-between">
                  <div className="settings-card-head">
                    <h3>{t("settings-view-mode-title")}</h3>
                    <p className="field-hint">{t("settings-view-mode-desc")}</p>
                  </div>
                  <ViewModeToggle
                    mode={(settings.view_mode ?? "boxes") as ViewMode}
                    onChange={(nextMode) => updateDeviceSetting({ view_mode: nextMode })}
                    testId="settings-view-mode-toggle"
                  />
                </div>

                <div className="settings-form-grid">
                  <button
                    type="button"
                    className="view-mode-option-card"
                    aria-pressed={(settings.view_mode ?? "boxes") === "boxes"}
                    data-testid="settings-view-mode-boxes"
                    onClick={() => updateDeviceSetting({ view_mode: "boxes" })}
                  >
                    <span className="view-mode-option-head">
                      <strong>{t("view-mode-boxes")}</strong>
                      {(settings.view_mode ?? "boxes") === "boxes" && (
                        <span className="theme-card-active-check" aria-hidden="true">
                          ✓
                        </span>
                      )}
                    </span>
                    <span className="field-hint">{t("settings-view-mode-boxes-desc")}</span>
                  </button>
                  <button
                    type="button"
                    className="view-mode-option-card"
                    aria-pressed={settings.view_mode === "spreadsheet"}
                    data-testid="settings-view-mode-spreadsheet"
                    onClick={() => updateDeviceSetting({ view_mode: "spreadsheet" })}
                  >
                    <span className="view-mode-option-head">
                      <strong>{t("view-mode-spreadsheet")}</strong>
                      {settings.view_mode === "spreadsheet" && (
                        <span className="theme-card-active-check" aria-hidden="true">
                          ✓
                        </span>
                      )}
                    </span>
                    <span className="field-hint">{t("settings-view-mode-spreadsheet-desc")}</span>
                  </button>
                </div>
              </section>

              <section className="settings-card">
                <div className="settings-card-head">
                  <h3>{t("settings-theme")}</h3>
                  <p className="field-hint">{t("settings-theme-desc")}</p>
                </div>

                <div className="field">
                  <label className="field-label" htmlFor="settings-theme-select">
                    {t("settings-theme")}
                  </label>
                  <select
                    id="settings-theme-select"
                    value={settings.theme}
                    onChange={(e) => updateDeviceSetting({ theme: e.target.value as ThemeId })}
                  >
                    {GREXA_THEMES.map((theme) => (
                      <option key={theme.id} value={theme.id}>
                        {t(theme.labelKey)}
                      </option>
                    ))}
                  </select>
                </div>

                <div
                  ref={themeGridRef}
                  className="theme-swatch-grid"
                  role="group"
                  aria-label={t("settings-theme")}
                >
                  {GREXA_THEMES.map((theme, index) => {
                    const isSelected = settings.theme === theme.id;
                    return (
                      <button
                        key={theme.id}
                        type="button"
                        className="theme-card"
                        aria-pressed={isSelected}
                        data-theme-choice={theme.id}
                        data-theme-mode={theme.mode}
                        onClick={() => updateDeviceSetting({ theme: theme.id })}
                        onKeyDown={(e) => handleThemeSwatchKeyDown(index, e)}
                      >
                        <div
                          className="theme-card-preview"
                          aria-hidden="true"
                          style={
                            theme.mode === "system"
                              ? {
                                  background: `linear-gradient(135deg, ${theme.palette[0]} 50%, ${theme.palette[1]} 50%)`,
                                }
                              : { backgroundColor: theme.palette[0] }
                          }
                        >
                          <span
                            className="theme-card-preview-bar"
                            style={{ backgroundColor: theme.palette[1] }}
                          />
                          <span
                            className="theme-card-preview-accent"
                            style={{ backgroundColor: theme.palette[3] }}
                          />
                          {isSelected && (
                            <span
                              className="theme-card-active-check"
                              data-testid={`theme-active-check-${theme.id}`}
                              aria-hidden="true"
                            >
                              ✓
                            </span>
                          )}
                        </div>
                        <div className="theme-card-meta-row">
                          <div
                            className="theme-palette-dots"
                            data-testid={`theme-palette-${theme.id}`}
                            aria-hidden="true"
                          >
                            {theme.palette.map((color, dotIndex) => (
                              <span
                                key={dotIndex}
                                className="theme-palette-dot"
                                style={{ backgroundColor: color }}
                              />
                            ))}
                          </div>
                          <span className="theme-card-mode-icon" aria-hidden="true">
                            {theme.mode === "light" ? (
                              <svg
                                width="12"
                                height="12"
                                viewBox="0 0 24 24"
                                fill="none"
                                stroke="currentColor"
                                strokeWidth="2.2"
                                strokeLinecap="round"
                                strokeLinejoin="round"
                              >
                                <circle cx="12" cy="12" r="4" />
                                <line x1="12" y1="2" x2="12" y2="5" />
                                <line x1="12" y1="19" x2="12" y2="22" />
                                <line x1="4.93" y1="4.93" x2="7.05" y2="7.05" />
                                <line x1="16.95" y1="16.95" x2="19.07" y2="19.07" />
                                <line x1="2" y1="12" x2="5" y2="12" />
                                <line x1="19" y1="12" x2="22" y2="12" />
                                <line x1="4.93" y1="19.07" x2="7.05" y2="16.95" />
                                <line x1="16.95" y1="7.05" x2="19.07" y2="4.93" />
                              </svg>
                            ) : theme.mode === "dark" ? (
                              <svg
                                width="12"
                                height="12"
                                viewBox="0 0 24 24"
                                fill="none"
                                stroke="currentColor"
                                strokeWidth="2.2"
                                strokeLinecap="round"
                                strokeLinejoin="round"
                              >
                                <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />
                              </svg>
                            ) : (
                              <svg
                                width="12"
                                height="12"
                                viewBox="0 0 24 24"
                                fill="none"
                                stroke="currentColor"
                                strokeWidth="2.2"
                                strokeLinecap="round"
                                strokeLinejoin="round"
                              >
                                <circle cx="12" cy="12" r="9" />
                                <path d="M12 3a9 9 0 0 0 0 18z" fill="currentColor" />
                              </svg>
                            )}
                          </span>
                        </div>
                        <span className="theme-card-label">{t(theme.labelKey)}</span>
                      </button>
                    );
                  })}
                </div>
              </section>

              <section className="settings-card">
                <div className="settings-card-head">
                  <h3>{t("settings-accessibility-title")}</h3>
                  <p className="field-hint">{t("settings-accessibility-desc")}</p>
                </div>

                <div className="field">
                  <label className="field-label" htmlFor="settings-density-select">
                    {t("settings-density")}
                  </label>
                  <div className="density-control-row">
                    <div
                      className="density-segmented"
                      role="group"
                      aria-label={t("settings-density")}
                    >
                      {(
                        [
                          { id: "compact", labelKey: "settings-density-compact" },
                          { id: "normal", labelKey: "settings-density-normal" },
                          { id: "spacious", labelKey: "settings-density-spacious" },
                        ] as const
                      ).map((opt) => {
                        const activeDensity = normalizeDensity(settings.density);
                        const isActive = activeDensity === opt.id;
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            className={
                              isActive
                                ? "density-segmented-btn density-segmented-btn--active"
                                : "density-segmented-btn"
                            }
                            aria-pressed={isActive}
                            data-testid={`settings-density-option-${opt.id}`}
                            onClick={() => updateDeviceSetting({ density: opt.id })}
                          >
                            {t(opt.labelKey)}
                          </button>
                        );
                      })}
                    </div>
                    <select
                      id="settings-density-select"
                      value={normalizeDensity(settings.density)}
                      onChange={(e) =>
                        updateDeviceSetting({ density: e.target.value as DensityMode })
                      }
                    >
                      <option value="compact">{t("settings-density-compact")}</option>
                      <option value="normal">{t("settings-density-normal")}</option>
                      <option value="spacious">{t("settings-density-spacious")}</option>
                    </select>
                  </div>
                </div>

                {(() => {
                  const activeDensity = normalizeDensity(settings.density);
                  const pillKey: StaticMessageId =
                    activeDensity === "compact"
                      ? "settings-density-preview-pill-compact"
                      : activeDensity === "spacious"
                        ? "settings-density-preview-pill-spacious"
                        : "settings-density-preview-pill-normal";
                  const maskAmounts = settings.mask_amounts ?? false;
                  const previewCurrency = !unlocked
                    ? "USD"
                    : (bookStatus?.reporting_currency || reportingCurrency || "USD")
                        .trim()
                        .toUpperCase() || "USD";
                  const previewScale = resolveDensityPreviewScale(
                    previewCurrency,
                    currencies,
                    unlocked,
                    bookStatus,
                  );
                  const sampleRows: ReadonlyArray<{
                    id: string;
                    nameKey: StaticMessageId;
                    typeKey: StaticMessageId;
                    minorUnits: string;
                    isDebt: boolean;
                  }> = [
                    {
                      id: "checking",
                      nameKey: "settings-density-preview-sample-checking",
                      typeKey: "settings-density-preview-type-checking",
                      minorUnits: wholeUnitsToMinor(4250, previewScale),
                      isDebt: false,
                    },
                    {
                      id: "savings",
                      nameKey: "settings-density-preview-sample-savings",
                      typeKey: "settings-density-preview-type-savings",
                      minorUnits: wholeUnitsToMinor(18500, previewScale),
                      isDebt: false,
                    },
                    {
                      id: "card",
                      nameKey: "settings-density-preview-sample-card",
                      typeKey: "settings-density-preview-type-card",
                      minorUnits: wholeUnitsToMinor(640, previewScale),
                      isDebt: true,
                    },
                  ];

                  return (
                    <div
                      className="density-preview-card"
                      data-testid="settings-density-preview"
                      data-density-preview={activeDensity}
                    >
                      <div className="density-preview-header">
                        <span className="density-preview-title">
                          {t("settings-density-preview-title")}
                        </span>
                        <span
                          className="density-preview-pill"
                          data-testid="settings-density-preview-pill"
                        >
                          {t(pillKey)}
                        </span>
                      </div>
                      <table
                        className="density-preview-table"
                        data-density-preview={activeDensity}
                        aria-label={t("settings-density-preview-title")}
                      >
                        <thead>
                          <tr>
                            <th scope="col">{t("settings-density-preview-col-account")}</th>
                            <th scope="col">{t("settings-density-preview-col-type")}</th>
                            <th scope="col" className="density-preview-col-balance">
                              {t("settings-density-preview-col-balance")}
                            </th>
                          </tr>
                        </thead>
                        <tbody>
                          {sampleRows.map((row) => (
                            <tr key={row.id} data-testid="density-preview-row">
                              <td className="density-preview-cell-account">{t(row.nameKey)}</td>
                              <td>
                                <span className="density-preview-type-badge">
                                  {t(row.typeKey)}
                                </span>
                              </td>
                              <td
                                className={
                                  row.isDebt
                                    ? "density-preview-cell--numeric density-preview-cell--debt"
                                    : "density-preview-cell--numeric"
                                }
                              >
                                <span
                                  className={maskAmounts ? "amount-masked" : undefined}
                                  data-testid={`density-preview-amount-${row.id}`}
                                >
                                  {formatMoney(row.minorUnits, previewCurrency, previewScale)}
                                </span>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  );
                })()}

                <label className="checkbox-field">
                  <input
                    type="checkbox"
                    checked={settings.high_contrast}
                    onChange={(e) => updateDeviceSetting({ high_contrast: e.target.checked })}
                  />
                  <span>
                    <strong>{t("settings-high-contrast")}</strong>
                    <div className="field-hint">{t("settings-high-contrast-help")}</div>
                  </span>
                </label>

                <label className="checkbox-field">
                  <input
                    type="checkbox"
                    checked={settings.reduced_motion}
                    onChange={(e) => updateDeviceSetting({ reduced_motion: e.target.checked })}
                  />
                  <span>
                    <strong>{t("settings-reduced-motion")}</strong>
                    <div className="field-hint">{t("settings-reduced-motion-help")}</div>
                  </span>
                </label>

                <label className="checkbox-field">
                  <input
                    type="checkbox"
                    data-testid="settings-show-sidebar-counts"
                    checked={settings.show_sidebar_counts ?? true}
                    onChange={(e) =>
                      updateDeviceSetting({ show_sidebar_counts: e.target.checked })
                    }
                  />
                  <span>
                    <strong>{t("settings-show-sidebar-counts")}</strong>
                    <div className="field-hint">{t("settings-show-sidebar-counts-help")}</div>
                  </span>
                </label>

                <label className="checkbox-field">
                  <input
                    type="checkbox"
                    data-testid="settings-mask-amounts"
                    checked={settings.mask_amounts ?? false}
                    onChange={(e) => updateDeviceSetting({ mask_amounts: e.target.checked })}
                  />
                  <span>
                    <strong>{t("settings-mask-amounts")}</strong>
                    <div className="field-hint">{t("settings-mask-amounts-help")}</div>
                  </span>
                </label>
              </section>

              <section
                className="settings-card settings-reset-layout-card"
                data-testid="settings-reset-layout-card"
              >
                <div className="settings-card-head">
                  <h3>{t("settings-reset-layout-title")}</h3>
                  <p className="field-hint">{t("settings-reset-layout-desc")}</p>
                </div>

                <div className="settings-reset-layout-grid">
                  <div className="settings-reset-layout-box settings-reset-layout-box--reset">
                    <strong className="settings-reset-layout-box-heading">
                      {t("settings-reset-layout-resets-heading")}
                    </strong>
                    <p className="field-hint">{t("settings-reset-layout-resets-body")}</p>
                  </div>
                  <div className="settings-reset-layout-box settings-reset-layout-box--preserved">
                    <strong className="settings-reset-layout-box-heading">
                      {t("settings-reset-layout-preserved-heading")}
                    </strong>
                    <p className="field-hint">{t("settings-reset-layout-preserved-body")}</p>
                  </div>
                </div>

                {!resetLayoutConfirmOpen ? (
                  <div className="settings-reset-layout-actions">
                    <button
                      ref={resetLayoutTriggerRef}
                      type="button"
                      className="btn-sm"
                      data-testid="settings-reset-layout-trigger-btn"
                      onClick={() => setResetLayoutConfirmOpen(true)}
                    >
                      {t("settings-reset-layout-trigger")}
                    </button>
                  </div>
                ) : (
                  <div
                    className="settings-reset-layout-confirm"
                    role="group"
                    aria-label={t("settings-reset-layout-title")}
                    data-testid="settings-reset-layout-confirm-box"
                  >
                    <p className="settings-reset-layout-confirm-prompt">
                      {t("settings-reset-layout-confirm-prompt")}
                    </p>
                    <div className="settings-reset-layout-confirm-actions">
                      <button
                        type="button"
                        className="btn-danger btn-sm"
                        data-testid="settings-reset-layout-confirm-btn"
                        onClick={handleConfirmResetViewLayout}
                      >
                        {t("settings-reset-layout-confirm")}
                      </button>
                      <button
                        type="button"
                        className="btn-sm"
                        data-testid="settings-reset-layout-cancel-btn"
                        onClick={() => {
                          setResetLayoutConfirmOpen(false);
                          resetLayoutTriggerRef.current?.focus();
                        }}
                      >
                        {t("settings-reset-layout-cancel")}
                      </button>
                    </div>
                  </div>
                )}
              </section>
            </div>
          </div>
        )}

        {activeBlade === "workflow" && (
          <div className="settings-subpage" data-testid="settings-panel-workflow">
            <header className="settings-pane-header">
              <div className="settings-pane-header-left">
                <h2 className="settings-pane-title">{t("settings-blade-workflow")}</h2>
                <p className="settings-pane-subtitle">{t("settings-workflow-desc")}</p>
              </div>
              {savedNoticeVisible && (
                <span className="settings-saved-pill" role="status" data-testid="settings-saved-pill">
                  {t("settings-saved")}
                </span>
              )}
            </header>

            <div className="settings-pane-scroll">
              <fieldset className="settings-card">
                <legend>{t("settings-optional-sidebar-modules")}</legend>
                <div className="settings-form-grid">
                  {OPTIONAL_NAV_SCREENS.map((id) => {
                    const hidden = settings.hidden_nav_screens ?? [];
                    return (
                      <label key={id} className="checkbox-field">
                        <input
                          type="checkbox"
                          checked={!hidden.includes(id)}
                          onChange={(e) =>
                            updateDeviceSetting({
                              hidden_nav_screens: e.target.checked
                                ? hidden.filter((screen) => screen !== id)
                                : [...hidden, id],
                            })
                          }
                        />
                        {t(SCREEN_NAV_LABEL_KEY[id])}
                      </label>
                    );
                  })}
                </div>
              </fieldset>
              <section className="settings-card">
                <div className="settings-form-grid">
                  <div className="field">
                    <label className="field-label" htmlFor="settings-start-screen">
                      {t("settings-start-screen")}
                    </label>
                    <select
                      id="settings-start-screen"
                      data-testid="settings-start-screen"
                      value={settings.default_start_screen ?? "needs-review"}
                      onChange={(e) =>
                        updateDeviceSetting({ default_start_screen: e.target.value })
                      }
                    >
                      {START_SCREEN_IDS.map((screenId) => (
                        <option key={screenId} value={screenId}>
                          {t(SCREEN_NAV_LABEL_KEY[screenId])}
                        </option>
                      ))}
                    </select>
                    <div className="field-hint">{t("settings-start-screen-help")}</div>
                  </div>

                  <div className="field">
                    <label className="field-label" htmlFor="settings-default-status">
                      {t("settings-default-status")}
                    </label>
                    <select
                      id="settings-default-status"
                      data-testid="settings-default-status"
                      value={settings.default_account_status ?? "open"}
                      onChange={(e) =>
                        updateDeviceSetting({
                          default_account_status: e.target.value as AccountStatusDefault,
                        })
                      }
                    >
                      <option value="open">{t("status-filter-open")}</option>
                      <option value="closed">{t("status-filter-closed")}</option>
                      <option value="all">{t("status-filter-all")}</option>
                    </select>
                    <div className="field-hint">{t("settings-default-status-help")}</div>
                  </div>

                  <div className="field">
                    <label className="field-label" htmlFor="settings-date-format">
                      {t("settings-date-format")}
                    </label>
                    <select
                      id="settings-date-format"
                      data-testid="settings-date-format"
                      value={settings.date_format ?? "locale"}
                      onChange={(e) =>
                        updateDeviceSetting({
                          date_format: e.target.value as DateDisplayFormat,
                        })
                      }
                    >
                      <option value="locale">{t("settings-date-format-locale")}</option>
                      <option value="iso">{t("settings-date-format-iso")}</option>
                      <option value="us">{t("settings-date-format-us")}</option>
                      <option value="eu">{t("settings-date-format-eu")}</option>
                    </select>
                    <div className="field-hint">{t("settings-date-format-help")}</div>
                  </div>

                  <div className="field">
                    <label className="field-label" htmlFor="settings-clipboard-clear">
                      {t("settings-clipboard-clear")}
                    </label>
                    <input
                      id="settings-clipboard-clear"
                      data-testid="settings-clipboard-clear"
                      type="number"
                      min={5}
                      max={300}
                      step={1}
                      className="mono-num"
                      value={clipboardSecondsDraft}
                      onChange={(e) => {
                        const raw = e.target.value;
                        setClipboardSecondsDraft(raw);
                        const parsed = Number(raw);
                        if (Number.isInteger(parsed) && parsed >= 5 && parsed <= 300) {
                          updateDeviceSetting({ clipboard_clear_seconds: parsed });
                        }
                      }}
                      onBlur={() => {
                        const clamped = normalizeClipboardClearSeconds(Number(clipboardSecondsDraft));
                        setClipboardSecondsDraft(String(clamped));
                        if (clamped !== (settings.clipboard_clear_seconds ?? 20)) {
                          updateDeviceSetting({ clipboard_clear_seconds: clamped });
                        }
                      }}
                    />
                    <div className="field-hint">{t("settings-clipboard-clear-help")}</div>
                  </div>
                </div>

                <label className="checkbox-field">
                  <input
                    type="checkbox"
                    checked={settings.auto_collapse_sidebar_in_spreadsheet ?? false}
                    onChange={(e) =>
                      updateDeviceSetting({ auto_collapse_sidebar_in_spreadsheet: e.target.checked })
                    }
                  />
                  <strong>{t("settings-auto-collapse-sidebar-in-spreadsheet")}</strong>
                </label>

                <label className="checkbox-field">
                  <input
                    type="checkbox"
                    data-testid="settings-auto-collapse-header"
                    checked={settings.auto_collapse_header_in_spreadsheet ?? false}
                    onChange={(e) =>
                      updateDeviceSetting({ auto_collapse_header_in_spreadsheet: e.target.checked })
                    }
                  />
                  <strong>{t("settings-auto-collapse-header-in-spreadsheet")}</strong>
                </label>

                <label className="checkbox-field">
                  <input
                    type="checkbox"
                    data-testid="settings-hide-zero-balances"
                    checked={settings.show_zero_balances === false}
                    onChange={(e) =>
                      updateDeviceSetting({ show_zero_balances: !e.target.checked })
                    }
                  />
                  <span>
                    <strong>{t("settings-hide-zero-balances")}</strong>
                    <div className="field-hint">{t("settings-hide-zero-balances-help")}</div>
                  </span>
                </label>

                <label className="checkbox-field">
                  <input
                    type="checkbox"
                    data-testid="settings-enter-advances"
                    checked={settings.inline_quick_save_on_enter ?? true}
                    onChange={(e) =>
                      updateDeviceSetting({ inline_quick_save_on_enter: e.target.checked })
                    }
                  />
                  <span>
                    <strong>{t("settings-enter-advances")}</strong>
                    <div className="field-hint">{t("settings-enter-advances-help")}</div>
                  </span>
                </label>

                <label className="checkbox-field">
                  <input
                    type="checkbox"
                    data-testid="settings-confirm-delete"
                    checked={settings.confirm_before_delete ?? true}
                    onChange={(e) =>
                      updateDeviceSetting({ confirm_before_delete: e.target.checked })
                    }
                  />
                  <span>
                    <strong>{t("settings-confirm-delete")}</strong>
                    <div className="field-hint">{t("settings-confirm-delete-help")}</div>
                  </span>
                </label>
              </section>
            </div>
          </div>
        )}

        {activeBlade === "language" && (
          <div className="settings-subpage" data-testid="settings-panel-language">
            <header className="settings-pane-header">
              <div className="settings-pane-header-left">
                <h2 className="settings-pane-title">{t("settings-blade-language")}</h2>
                <p className="settings-pane-subtitle">{t("settings-language-desc")}</p>
              </div>
              {savedNoticeVisible && (
                <span className="settings-saved-pill" role="status" data-testid="settings-saved-pill">
                  {t("settings-saved")}
                </span>
              )}
            </header>

            <div className="settings-pane-scroll">
              <section className="settings-card">
                <div className="field">
                  <label className="field-label" htmlFor="settings-language-select">
                    {t("settings-language")}
                  </label>
                  <select
                    id="settings-language-select"
                    value={selectedLanguageValue}
                    onChange={(e) => updateDeviceSetting({ language: e.target.value })}
                  >
                    <option value="system">{t("settings-language-system")}</option>
                    {supportedLocales.map((code) => (
                      <option key={code} value={code}>
                        {getLocaleDisplayName(code, locale)}
                      </option>
                    ))}
                  </select>
                </div>
              </section>
            </div>
          </div>
        )}

        {unlocked && activeBlade === "ledger-security" && (
          <div className="settings-subpage" data-testid="settings-panel-ledger-security">
            <header className="settings-pane-header">
              <div className="settings-pane-header-left">
                <h2 className="settings-pane-title">{t("settings-blade-ledger-security")}</h2>
                <p className="settings-pane-subtitle">{t("settings-ledger-security-desc")}</p>
              </div>
              {savedNoticeVisible && (
                <span className="settings-saved-pill" role="status" data-testid="settings-saved-pill">
                  {t("settings-saved")}
                </span>
              )}
            </header>

            <div className="settings-pane-scroll">
              <StatusBanner
                banner={ledgerBanner}
                onDismiss={() => setLedgerBanner(null)}
                testId="settings-ledger-banner"
              />

              <section className="settings-card">
                <div className="settings-card-head">
                  <h3>{t("settings-ledger-status-title")}</h3>
                </div>

                <div className="secret-box">
                  <div className="secret-row">
                    <span className="field-label">{t("settings-connection-status")}</span>
                    {bookMode === "hosted" && bookStatus?.host_url ? (
                      <span className="mono-num" data-testid="book-status-hosted">
                        {t("book-status-hosted", { url: bookStatus.host_url })}
                      </span>
                    ) : bookStatus?.path ? (
                      <span className="mono-num" data-testid="settings-book-status-unlocked">
                        {t("book-status-unlocked", { path: bookStatus.path })}
                      </span>
                    ) : (
                      <span className="mono-num">{t("settings-status-unlocked")}</span>
                    )}
                  </div>

                  {today && bookStatus?.time_zone && (
                    <div className="secret-row secret-row--bordered">
                      <span className="field-label">{t("auth-time-zone")}</span>
                      <span className="mono-num" data-testid="settings-book-today">
                        {t("book-status-today", {
                          date: formatDate(today),
                          timeZone: bookStatus.time_zone,
                        })}
                      </span>
                    </div>
                  )}

                  <div className="secret-row secret-row--bordered">
                    <span className="field-label" data-testid="settings-default-currency-label">
                      {t("settings-default-currency")}
                    </span>
                    <span className="mono-num" data-testid="settings-default-currency-value">
                      {t("book-status-reporting", { currency: reportingCurrency })}
                    </span>
                  </div>

                  <div className="secret-row secret-row--bordered">
                    <span className="field-label">{t("settings-autolock-label")}</span>
                    <span className="mono-num" data-testid="settings-autolock-value">
                      {(bookStatus?.idle_minutes ?? 5) === 0
                        ? t("book-status-idle-never")
                        : t("book-status-idle", { minutes: bookStatus?.idle_minutes ?? 5 })}
                    </span>
                  </div>
                </div>
              </section>

              <SettingsSecurityOverviewCard
                settings={settings}
                idleMinutes={bookStatus?.idle_minutes}
                schemaVersion={healthReport?.schema_version ?? aboutInfo.schema_version}
                lockEpoch={lockEpoch}
              />

              <SettingsHostedDiagnosticsCard
                bookMode={bookMode}
                bookStatus={bookStatus}
                lockEpoch={lockEpoch}
              />

              <section className="settings-card">
                <div className="settings-card-head">
                  <h3>{t("settings-book-edit-title")}</h3>
                  <p className="field-hint">{t("settings-book-edit-desc")}</p>
                </div>

                <form
                  className="form-grid"
                  data-testid="settings-book-form"
                  onSubmit={(e) => void handleSaveBookSettings(e)}
                >
                  <div className="settings-form-grid">
                    <label className="field">
                      <span className="field-label">{t("settings-default-currency")}</span>
                      <select
                        id="settings-book-currency"
                        data-testid="settings-book-currency"
                        value={bookCurrency}
                        disabled={isReadOnlyMismatch || bookSaveBusy}
                        onChange={(e) => setBookCurrency(e.target.value)}
                      >
                        {availableCurrencies.map((code) => (
                          <option key={code} value={code}>
                            {code}
                          </option>
                        ))}
                      </select>
                    </label>

                    <label className="field">
                      <span className="field-label">{t("auth-time-zone")}</span>
                      <select
                        id="settings-book-timezone"
                        data-testid="settings-book-timezone"
                        value={bookTimeZone}
                        disabled={isReadOnlyMismatch || bookSaveBusy}
                        onChange={(e) => setBookTimeZone(e.target.value)}
                      >
                        {availableTimeZones.map((tz) => (
                          <option key={tz} value={tz}>
                            {tz}
                          </option>
                        ))}
                      </select>
                    </label>

                    <label className="field">
                      <span className="field-label">{t("settings-staleness-fresh-days")}</span>
                      <input
                        id="settings-book-fresh-days"
                        data-testid="settings-book-fresh-days"
                        type="number"
                        min={1}
                        max={3650}
                        className="mono-num"
                        value={bookFreshDays}
                        disabled={isReadOnlyMismatch || bookSaveBusy}
                        onChange={(e) => setBookFreshDays(e.target.value)}
                      />
                    </label>

                    <label className="field">
                      <span className="field-label">{t("settings-staleness-aging-days")}</span>
                      <input
                        id="settings-book-aging-days"
                        data-testid="settings-book-aging-days"
                        type="number"
                        min={1}
                        max={3650}
                        className="mono-num"
                        value={bookAgingDays}
                        disabled={isReadOnlyMismatch || bookSaveBusy}
                        onChange={(e) => setBookAgingDays(e.target.value)}
                      />
                    </label>
                  </div>

                  <div className="field">
                    <span className="field-label">{t("settings-autolock-label")}</span>
                    <div className="settings-preset-row">
                      <button
                        type="button"
                        className={
                          bookIdleMinutes.trim() !== "" && Number(bookIdleMinutes) === 0
                            ? "chip chip--active"
                            : "chip"
                        }
                        aria-pressed={bookIdleMinutes.trim() !== "" && Number(bookIdleMinutes) === 0}
                        disabled={isReadOnlyMismatch || bookSaveBusy}
                        data-testid="settings-idle-preset-0"
                        onClick={() => setBookIdleMinutes("0")}
                      >
                        {t("settings-autolock-never")}
                      </button>
                      {IDLE_PRESETS.map((minutes) => (
                        <button
                          key={minutes}
                          type="button"
                          className={
                            bookIdleMinutes.trim() !== "" && Number(bookIdleMinutes) === minutes
                              ? "chip chip--active"
                              : "chip"
                          }
                          aria-pressed={
                            bookIdleMinutes.trim() !== "" && Number(bookIdleMinutes) === minutes
                          }
                          disabled={isReadOnlyMismatch || bookSaveBusy}
                          data-testid={`settings-idle-preset-${minutes}`}
                          onClick={() => setBookIdleMinutes(String(minutes))}
                        >
                          {t("settings-autolock-preset", { minutes })}
                        </button>
                      ))}
                      <input
                        id="settings-book-idle-minutes"
                        data-testid="settings-book-idle-minutes"
                        type="number"
                        min={0}
                        max={1440}
                        className="mono-num"
                        style={{ width: "96px" }}
                        aria-label={t("settings-autolock-custom")}
                        value={bookIdleMinutes}
                        disabled={isReadOnlyMismatch || bookSaveBusy}
                        onChange={(e) => setBookIdleMinutes(e.target.value)}
                      />
                    </div>
                    <div className="field-hint">{t("settings-autolock-help")}</div>
                  </div>

                  <label className="checkbox-field">
                    <input
                      type="checkbox"
                      data-testid="settings-book-include-entities"
                      checked={bookIncludeEntities}
                      disabled={isReadOnlyMismatch || bookSaveBusy}
                      onChange={(e) => setBookIncludeEntities(e.target.checked)}
                    />
                    <span>
                      <strong>{t("settings-include-entities")}</strong>
                      <div className="field-hint">{t("settings-include-entities-help")}</div>
                    </span>
                  </label>

                  <div className="btn-row">
                    <button
                      type="submit"
                      className="btn-primary"
                      disabled={isReadOnlyMismatch || bookSaveBusy}
                      data-testid="settings-book-save-btn"
                    >
                      {t("settings-save-ledger")}
                    </button>
                  </div>
                </form>
              </section>

              <section className="settings-card" data-testid="settings-diagnostics-card">
                <div className="row-between">
                  <div className="settings-card-head">
                    <h3>{t("settings-diagnostics-title")}</h3>
                    <p className="field-hint">{t("settings-diagnostics-desc")}</p>
                  </div>
                  <div className="btn-row">
                    <button
                      type="button"
                      className="btn-sm"
                      disabled={healthBusy}
                      data-testid="settings-health-check-btn"
                      onClick={() => void handleRunHealthCheck()}
                    >
                      {t("settings-health-run")}
                    </button>
                    <button
                      type="button"
                      className="btn-sm"
                      disabled={auditBusy}
                      data-testid="settings-audit-refresh-btn"
                      onClick={() => void loadAuditLog()}
                    >
                      {t("settings-audit-load")}
                    </button>
                    <button
                      type="button"
                      className="btn-sm"
                      disabled={auditBusy || filteredAuditEntries.length === 0}
                      data-testid="audit-copy-tsv-btn"
                      onClick={() => void handleCopyAuditTsv()}
                    >
                      {auditCopied
                        ? t("settings-audit-copy-tsv-copied")
                        : t("settings-audit-copy-tsv")}
                    </button>
                  </div>
                </div>

                {healthReport && healthSummary && (
                  <div
                    className={`health-status-card ${
                      healthSummary.isHealthy
                        ? "health-status-card--healthy"
                        : "health-status-card--issues"
                    }`}
                    role="status"
                    data-testid="health-status-card"
                  >
                    <div className="health-status-header">
                      <span
                        className={healthSummary.badgeClass}
                        data-testid="health-status-badge"
                      >
                        {healthSummary.isHealthy
                          ? t("settings-health-status-healthy")
                          : t("settings-health-status-issues")}
                      </span>
                      <span
                        className="health-status-summary"
                        data-testid="settings-health-result"
                      >
                        {healthSummary.isHealthy
                          ? t("settings-health-ok", {
                              version: healthReport.schema_version,
                              rows: formatInt(healthReport.total_rows),
                            })
                          : t("settings-health-issues", {
                              count: Math.max(healthSummary.issues.length, 1),
                            })}
                      </span>
                    </div>

                    <div className="health-metrics-row">
                      <div className="health-metric-pill" data-testid="health-metric-schema">
                        <span className="health-metric-label">
                          {t("settings-health-metric-schema")}
                        </span>
                        <span className="health-metric-value mono-num">
                          {healthSummary.schemaLabel}
                        </span>
                      </div>
                      <div className="health-metric-pill" data-testid="health-metric-tables">
                        <span className="health-metric-label">
                          {t("settings-health-metric-tables")}
                        </span>
                        <span className="health-metric-value mono-num">
                          {formatInt(healthSummary.totalTables)}
                        </span>
                      </div>
                      <div className="health-metric-pill" data-testid="health-metric-rows">
                        <span className="health-metric-label">
                          {t("settings-health-metric-rows")}
                        </span>
                        <span className="health-metric-value mono-num">
                          {formatInt(healthReport.total_rows)}
                        </span>
                      </div>
                      <div className="health-metric-pill" data-testid="health-metric-migrations">
                        <span className="health-metric-label">
                          {t("settings-health-metric-migrations")}
                        </span>
                        <span className="health-metric-value mono-num">
                          {formatInt(healthReport.applied_migrations.length)}
                        </span>
                      </div>
                      <div className="health-metric-pill" data-testid="health-metric-internal">
                        <span className="health-metric-label">
                          {t("settings-health-metric-internal")}
                        </span>
                        <span className="health-metric-value">
                          {healthReport.internal_tables_ok
                            ? t("settings-health-metric-internal-ok")
                            : t("settings-health-metric-internal-error")}
                        </span>
                      </div>
                      <div className="health-metric-pill" data-testid="health-metric-encryption">
                        <span className="health-metric-label">
                          {t("settings-health-metric-encryption")}
                        </span>
                        <span className="health-metric-value">
                          {t("settings-health-encryption-value")}
                        </span>
                      </div>
                    </div>

                    {healthSummary.issues.length > 0 && (
                      <div className="health-issues-box" data-testid="health-issues-list">
                        <div className="health-issues-title">
                          {t("settings-health-issues-heading")}
                        </div>
                        <ul className="health-issues-ul">
                          {healthSummary.issues.map((issue, idx) => (
                            <li key={`${idx}-${issue}`}>{issue}</li>
                          ))}
                        </ul>
                      </div>
                    )}

                    <div className="health-tables-disclosure">
                      <button
                        type="button"
                        className="health-tables-toggle"
                        aria-expanded={healthTablesExpanded}
                        aria-controls="settings-health-table-counts-panel"
                        data-testid="health-table-counts-toggle"
                        onClick={() => setHealthTablesExpanded((prev) => !prev)}
                      >
                        <span className="health-tables-caret" aria-hidden="true">
                          {healthTablesExpanded ? "▾" : "▸"}
                        </span>
                        <span>
                          {t("settings-health-tables-toggle", {
                            count: healthSummary.totalTables,
                          })}
                        </span>
                      </button>

                      {healthTablesExpanded && (
                        <div
                          id="settings-health-table-counts-panel"
                          className="health-tables-panel"
                          data-testid="health-table-counts"
                        >
                          <div className="health-tables-controls">
                            <button
                              type="button"
                              className="btn-sm"
                              data-testid="health-table-sort-toggle"
                              onClick={() =>
                                setHealthTableSort((prev) =>
                                  prev === "rows" ? "name" : "rows",
                                )
                              }
                            >
                              {healthTableSort === "rows"
                                ? t("settings-health-tables-sort-rows")
                                : t("settings-health-tables-sort-name")}
                            </button>

                            {healthSummary.emptyTablesCount > 0 &&
                              healthSummary.nonEmptyTablesCount > 0 && (
                                <label className="health-tables-empty-toggle">
                                  <input
                                    type="checkbox"
                                    checked={healthShowEmptyTables}
                                    data-testid="health-show-empty-tables"
                                    onChange={(e) =>
                                      setHealthShowEmptyTables(e.target.checked)
                                    }
                                  />
                                  <span>
                                    {t("settings-health-tables-show-empty", {
                                      count: healthSummary.emptyTablesCount,
                                    })}
                                  </span>
                                </label>
                              )}
                          </div>

                          {healthSummary.visibleTables.length === 0 ? (
                            <div className="field-hint">
                              {t("settings-health-tables-empty")}
                            </div>
                          ) : (
                            <table className="health-tables-grid">
                              <thead>
                                <tr>
                                  <th>{t("settings-health-tables-col-table")}</th>
                                  <th className="health-tables-col-rows">
                                    {t("settings-health-tables-col-rows")}
                                  </th>
                                </tr>
                              </thead>
                              <tbody>
                                {healthSummary.visibleTables.map(([tableName, rowCount]) => {
                                  const barPct =
                                    rowCount > 0
                                      ? Math.max(
                                          4,
                                          Math.round(
                                            (rowCount / healthSummary.maxRows) * 100,
                                          ),
                                        )
                                      : 0;
                                  return (
                                    <tr
                                      key={tableName}
                                      data-testid={`health-table-row-${tableName}`}
                                    >
                                      <td>
                                        <code className="health-table-name">{tableName}</code>
                                      </td>
                                      <td className="health-tables-cell-rows">
                                        <div className="health-table-count-wrap">
                                          <div
                                            className="health-table-bar-track"
                                            aria-hidden="true"
                                          >
                                            <div
                                              className="health-table-bar-fill"
                                              style={{ width: `${barPct}%` }}
                                            />
                                          </div>
                                          <span className="health-table-count mono-num">
                                            {formatInt(rowCount)}
                                          </span>
                                        </div>
                                      </td>
                                    </tr>
                                  );
                                })}
                              </tbody>
                            </table>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {auditEntries.length === 0 ? (
                  <div className="field-hint" data-testid="settings-audit-empty">
                    {t("settings-audit-empty")}
                  </div>
                ) : (
                  <>
                    <div className="audit-filter-bar" data-testid="audit-filter-bar">
                      <div
                        className="audit-category-chips"
                        role="group"
                        aria-label={t("settings-audit-filter-aria")}
                        data-testid="audit-category-filter"
                      >
                        {(
                          [
                            {
                              id: "all" as const,
                              label: t("settings-audit-filter-all"),
                              count: auditEntries.length,
                            },
                            {
                              id: "create" as const,
                              label: t("settings-audit-filter-create"),
                              count: auditCategoryCounts.create,
                            },
                            {
                              id: "update" as const,
                              label: t("settings-audit-filter-update"),
                              count: auditCategoryCounts.update,
                            },
                            {
                              id: "delete" as const,
                              label: t("settings-audit-filter-delete"),
                              count: auditCategoryCounts.delete,
                            },
                            {
                              id: "security" as const,
                              label: t("settings-audit-filter-security"),
                              count: auditCategoryCounts.security,
                            },
                            ...(auditCategoryCounts.other > 0
                              ? [
                                  {
                                    id: "other" as const,
                                    label: t("settings-audit-filter-other"),
                                    count: auditCategoryCounts.other,
                                  },
                                ]
                              : []),
                          ]
                        ).map((chip) => {
                          const active = auditCategoryFilter === chip.id;
                          return (
                            <button
                              key={chip.id}
                              type="button"
                              className={
                                active
                                  ? "audit-filter-chip audit-filter-chip--active"
                                  : "audit-filter-chip"
                              }
                              aria-pressed={active}
                              data-testid={`audit-filter-chip-${chip.id}`}
                              onClick={() => setAuditCategoryFilter(chip.id)}
                            >
                              <span>{chip.label}</span>
                              <span className="audit-filter-chip-count mono-num">
                                {chip.count}
                              </span>
                            </button>
                          );
                        })}
                      </div>

                      <div className="audit-filter-search-row">
                        <div className="audit-search-wrap">
                          <input
                            ref={auditSearchInputRef}
                            type="text"
                            className="audit-search-input"
                            data-testid="audit-search-input"
                            data-screen-filter-input="true"
                            value={auditSearchQuery}
                            placeholder={t("settings-audit-filter-search-placeholder")}
                            aria-label={t("settings-audit-filter-search-placeholder")}
                            onChange={(e) => setAuditSearchQuery(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === "Escape" && auditSearchQuery.length > 0) {
                                e.preventDefault();
                                e.stopPropagation();
                                setAuditSearchQuery("");
                              }
                            }}
                          />
                          {auditSearchQuery.length > 0 && (
                            <button
                              type="button"
                              className="audit-search-clear"
                              data-testid="audit-search-clear"
                              aria-label={t("settings-audit-filter-search-clear")}
                              onClick={() => {
                                setAuditSearchQuery("");
                                auditSearchInputRef.current?.focus();
                              }}
                            >
                              ×
                            </button>
                          )}
                        </div>

                        <div className="audit-filter-meta">
                          <span
                            className="field-hint mono-num"
                            data-testid="audit-filter-count"
                          >
                            {t("settings-audit-filter-showing", {
                              shown: filteredAuditEntries.length,
                              total: auditEntries.length,
                            })}
                          </span>
                          {(hasActiveAuditFilter || filteredAuditEntries.length === 0) && (
                            <button
                              type="button"
                              className="btn-sm"
                              data-testid="audit-clear-filters-btn"
                              onClick={() => {
                                setAuditCategoryFilter("all");
                                setAuditSearchQuery("");
                              }}
                            >
                              {t("settings-audit-filter-clear")}
                            </button>
                          )}
                        </div>
                      </div>
                    </div>

                    {filteredAuditEntries.length === 0 ? (
                      <div className="field-hint" data-testid="settings-audit-no-matches">
                        {t("settings-audit-filter-no-matches")}
                      </div>
                    ) : (
                      <table className="audit-log-table" data-testid="settings-audit-table">
                        <thead>
                          <tr>
                            <th>{t("settings-audit-time")}</th>
                            <th>{t("settings-audit-action")}</th>
                            <th>{t("settings-audit-entity")}</th>
                            <th>{t("settings-audit-summary")}</th>
                          </tr>
                        </thead>
                        <tbody>
                          {filteredAuditEntries.map((entry) => {
                            const category = classifyAuditAction(entry.action);
                            return (
                              <tr key={entry.id} data-testid={`audit-row-${entry.id}`}>
                                <td className="mono-num">{entry.recorded_at}</td>
                                <td>
                                  <span
                                    className={`${auditActionBadgeClass(category)} audit-action-badge`}
                                    data-testid={`audit-action-badge-${entry.id}`}
                                    data-audit-category={category}
                                  >
                                    {entry.action}
                                  </span>
                                </td>
                                <td className="mono-num">
                                  {entry.entity_table}
                                  {entry.record_id ? `#${entry.record_id}` : ""}
                                </td>
                                <td>{entry.summary}</td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    )}

                    <div
                      className="audit-pagination-bar"
                      data-testid="audit-pagination-bar"
                    >
                      <span
                        className="field-hint mono-num"
                        data-testid="audit-pagination-status"
                      >
                        {t("settings-audit-pagination-status", {
                          shown: filteredAuditEntries.length,
                          loaded: auditEntries.length,
                        })}
                      </span>
                      <div className="audit-pagination-controls">
                        <label className="audit-page-size-field">
                          <span>{t("settings-audit-page-size-label")}</span>
                          <select
                            className="audit-page-size-select mono-num"
                            data-testid="audit-page-size-select"
                            aria-label={t("settings-audit-page-size-label")}
                            value={auditPageSize}
                            disabled={auditBusy}
                            onChange={(e) => {
                              const nextSize = Number(e.target.value) as AuditPageSize;
                              if (AUDIT_PAGE_SIZE_OPTIONS.includes(nextSize)) {
                                handleAuditPageSizeChange(nextSize);
                              }
                            }}
                          >
                            {AUDIT_PAGE_SIZE_OPTIONS.map((size) => (
                              <option key={size} value={size}>
                                {size}
                              </option>
                            ))}
                          </select>
                        </label>
                        {hasMoreAuditRows ? (
                          <button
                            type="button"
                            className="btn-sm"
                            data-testid="audit-load-more-btn"
                            disabled={auditBusy}
                            onClick={handleAuditLoadMore}
                          >
                            {t("settings-audit-load-more", { count: auditLoadMoreStep })}
                          </button>
                        ) : (
                          auditLoaded && (
                            <span
                              className="audit-end-pill"
                              data-testid="audit-end-of-log"
                              role="status"
                            >
                              {t("settings-audit-end-of-log")}
                            </span>
                          )
                        )}
                      </div>
                    </div>
                  </>
                )}
              </section>

              <section className="settings-card">
                <div className="settings-card-head">
                  <h3>{t("settings-ledger-actions-title")}</h3>
                  <p className="field-hint">{t("settings-ledger-actions-desc")}</p>
                </div>
                <div className="btn-row">
                  {onLaunchSetupWizard && (
                    <button
                      type="button"
                      disabled={isReadOnlyMismatch}
                      data-testid="settings-launch-wizard-btn"
                      onClick={onLaunchSetupWizard}
                    >
                      {t("settings-launch-wizard")}
                    </button>
                  )}
                  {onLockBook && (
                    <button
                      type="button"
                      className="btn-danger"
                      data-testid="settings-lock-book-btn"
                      onClick={onLockBook}
                    >
                      {t("nav-lock")}
                    </button>
                  )}
                </div>
              </section>
            </div>
          </div>
        )}

        {unlocked && activeBlade === "people" && (
          <SettingsPeopleBlade
            client={client}
            people={people}
            accounts={accounts}
            isReadOnlyMismatch={isReadOnlyMismatch}
            lockEpoch={lockEpoch}
            onPeopleUpdated={onPeopleUpdated}
            onLockedError={onLockedError}
          />
        )}

        {unlocked && activeBlade === "reminders" && (
          <div className="settings-subpage" data-testid="settings-panel-reminders">
            <header className="settings-pane-header">
              <div className="settings-pane-header-left">
                <h2 className="settings-pane-title">{t("settings-blade-reminders")}</h2>
                <p className="settings-pane-subtitle">{t("settings-reminders-desc")}</p>
              </div>
              {remindersDirty && (
                <span
                  className="badge badge--aging"
                  role="status"
                  data-testid="settings-reminders-unsaved-pill"
                >
                  {t("drawer-notes-unsaved")}
                </span>
              )}
              {savedNoticeVisible && (
                <span className="settings-saved-pill" role="status" data-testid="settings-saved-pill">
                  {t("settings-saved")}
                </span>
              )}
            </header>

            <div className="settings-pane-scroll">
              <StatusBanner
                banner={remindersBanner}
                onDismiss={() => setRemindersBanner(null)}
                testId="settings-reminders-banner"
              />

              <section className="settings-card">
                <form
                  className="form-grid"
                  data-testid="settings-reminders-form"
                  onSubmit={(e) => void handleSaveReminders(e)}
                >
                  <div className="settings-form-grid">
                    <label className="field">
                      <span className="field-label">{t("ag-setting-document-expiry-days")}</span>
                      <input
                        type="number"
                        min={0}
                        step={1}
                        className="mono-num"
                        data-testid="settings-rem-doc-days"
                        value={remindersDraft.document_expiry_days}
                        disabled={isReadOnlyMismatch || remindersBusy}
                        onChange={(e) =>
                          setRemindersDraft((prev) => ({
                            ...prev,
                            document_expiry_days: e.target.value,
                          }))
                        }
                      />
                    </label>
                    <label className="field">
                      <span className="field-label">{t("ag-setting-policy-renewal-days")}</span>
                      <input
                        type="number"
                        min={0}
                        step={1}
                        className="mono-num"
                        data-testid="settings-rem-policy-days"
                        value={remindersDraft.policy_renewal_days}
                        disabled={isReadOnlyMismatch || remindersBusy}
                        onChange={(e) =>
                          setRemindersDraft((prev) => ({
                            ...prev,
                            policy_renewal_days: e.target.value,
                          }))
                        }
                      />
                    </label>
                    <label className="field">
                      <span className="field-label">{t("ag-setting-warranty-days")}</span>
                      <input
                        type="number"
                        min={0}
                        step={1}
                        className="mono-num"
                        data-testid="settings-rem-warranty-days"
                        value={remindersDraft.warranty_days}
                        disabled={isReadOnlyMismatch || remindersBusy}
                        onChange={(e) =>
                          setRemindersDraft((prev) => ({
                            ...prev,
                            warranty_days: e.target.value,
                          }))
                        }
                      />
                    </label>
                    <label className="field">
                      <span className="field-label">{t("ag-setting-warranty-miles")}</span>
                      <input
                        type="number"
                        min={0}
                        step={1}
                        className="mono-num"
                        data-testid="settings-rem-warranty-miles"
                        value={remindersDraft.warranty_miles}
                        disabled={isReadOnlyMismatch || remindersBusy}
                        onChange={(e) =>
                          setRemindersDraft((prev) => ({
                            ...prev,
                            warranty_miles: e.target.value,
                          }))
                        }
                      />
                    </label>
                    <label className="field">
                      <span className="field-label">{t("ag-setting-promo-rate-days")}</span>
                      <input
                        type="number"
                        min={0}
                        step={1}
                        className="mono-num"
                        data-testid="settings-rem-promo-days"
                        value={remindersDraft.promo_rate_days}
                        disabled={isReadOnlyMismatch || remindersBusy}
                        onChange={(e) =>
                          setRemindersDraft((prev) => ({
                            ...prev,
                            promo_rate_days: e.target.value,
                          }))
                        }
                      />
                    </label>
                    <label className="field">
                      <span className="field-label">{t("ag-setting-signup-bonus-days")}</span>
                      <input
                        type="number"
                        min={0}
                        step={1}
                        className="mono-num"
                        data-testid="settings-rem-sub-days"
                        value={remindersDraft.signup_bonus_days}
                        disabled={isReadOnlyMismatch || remindersBusy}
                        onChange={(e) =>
                          setRemindersDraft((prev) => ({
                            ...prev,
                            signup_bonus_days: e.target.value,
                          }))
                        }
                      />
                    </label>
                    <label className="field">
                      <span className="field-label">{t("ag-setting-annual-fee-days")}</span>
                      <input
                        type="number"
                        min={0}
                        step={1}
                        className="mono-num"
                        data-testid="settings-rem-af-days"
                        value={remindersDraft.annual_fee_days}
                        disabled={isReadOnlyMismatch || remindersBusy}
                        onChange={(e) =>
                          setRemindersDraft((prev) => ({
                            ...prev,
                            annual_fee_days: e.target.value,
                          }))
                        }
                      />
                    </label>
                    <label className="field">
                      <span className="field-label">{t("ag-setting-tax-installment-days")}</span>
                      <input
                        type="number"
                        min={0}
                        step={1}
                        className="mono-num"
                        data-testid="settings-rem-tax-days"
                        value={remindersDraft.tax_installment_days}
                        disabled={isReadOnlyMismatch || remindersBusy}
                        onChange={(e) =>
                          setRemindersDraft((prev) => ({
                            ...prev,
                            tax_installment_days: e.target.value,
                          }))
                        }
                      />
                    </label>
                    <label className="field">
                      <span className="field-label">{t("ag-setting-rate-lock-days")}</span>
                      <input
                        type="number"
                        min={0}
                        step={1}
                        className="mono-num"
                        data-testid="settings-rem-ratelock-days"
                        value={remindersDraft.rate_lock_days}
                        disabled={isReadOnlyMismatch || remindersBusy}
                        onChange={(e) =>
                          setRemindersDraft((prev) => ({
                            ...prev,
                            rate_lock_days: e.target.value,
                          }))
                        }
                      />
                    </label>
                    <label className="field">
                      <span className="field-label">{t("ag-setting-manual-premium-days")}</span>
                      <input
                        type="number"
                        min={0}
                        step={1}
                        className="mono-num"
                        data-testid="settings-rem-manual-prem-days"
                        value={remindersDraft.manual_premium_days}
                        disabled={isReadOnlyMismatch || remindersBusy}
                        onChange={(e) =>
                          setRemindersDraft((prev) => ({
                            ...prev,
                            manual_premium_days: e.target.value,
                          }))
                        }
                      />
                    </label>
                  </div>

                  <label className="checkbox-field">
                    <input
                      type="checkbox"
                      data-testid="settings-rem-notifications"
                      checked={remindersDraft.notifications_enabled}
                      disabled={isReadOnlyMismatch || remindersBusy}
                      onChange={(e) =>
                        setRemindersDraft((prev) => ({
                          ...prev,
                          notifications_enabled: e.target.checked,
                        }))
                      }
                    />
                    <span>
                      <strong>{t("ag-setting-notifications-enabled")}</strong>
                      <div className="field-hint">{t("ag-setting-notifications-help")}</div>
                    </span>
                  </label>

                  <div className="btn-row">
                    <button
                      type="submit"
                      className="btn-primary"
                      disabled={isReadOnlyMismatch || remindersBusy}
                      data-testid="settings-reminders-save-btn"
                    >
                      {t("dialog-save")}
                    </button>
                  </div>
                </form>
              </section>

              <SettingsRemindersPreviewCard
                draft={remindersDraft}
                today={today}
                disabled={isReadOnlyMismatch || remindersBusy}
                onRestoreDefaults={() => {
                  setRemindersDraft(agendaSettingsToDraft(DEFAULT_AGENDA_SETTINGS));
                  setRemindersBanner(null);
                }}
              />
            </div>
          </div>
        )}

        {unlocked && activeBlade === "backup-export" && exportableRegisters && (
          <div className="settings-subpage settings-subpage--backup" data-testid="settings-panel-backup-export">
            <div className="settings-pane-scroll">
              <BackupExportScreen
                client={client}
                exportable={exportableRegisters}
                mode={bookMode}
                readOnly={isReadOnlyMismatch}
                today={today}
                lockEpoch={lockEpoch}
                sessionGenRef={sessionGenRef}
                onLockedError={onLockedError ?? (() => {})}
              />
            </div>
          </div>
        )}

        {unlocked && activeBlade === "ai-mcp" && (
          <div className="settings-subpage" data-testid="settings-panel-ai-mcp">
            <header className="settings-pane-header">
              <div className="settings-pane-header-left">
                <h2 className="settings-pane-title">{t("settings-blade-ai-mcp")}</h2>
                <p className="settings-pane-subtitle">{t("mcp-subtitle")}</p>
              </div>
            </header>

            <div className="settings-pane-scroll">
              <section className="settings-card">
                <div className="settings-card-head">
                  <h3>{t("mcp-overview-title")}</h3>
                  <p className="field-hint">{t("mcp-overview-desc")}</p>
                </div>

                <div className="mcp-stats-grid" data-testid="mcp-stats">
                  <div className="mcp-stat-tile">
                    <span className="field-hint">{t("mcp-protocol-label")}</span>
                    <strong className="mono-num" data-testid="mcp-protocol-version">
                      {mcpInfo.protocol_version}
                    </strong>
                  </div>
                  <div className="mcp-stat-tile">
                    <span className="field-hint">{t("mcp-tools-label")}</span>
                    <strong className="mono-num" data-testid="mcp-tool-count">
                      {formatInt(mcpInfo.tool_count)}
                    </strong>
                  </div>
                  <div className="mcp-stat-tile">
                    <span className="field-hint">{t("mcp-resources-label")}</span>
                    <strong className="mono-num" data-testid="mcp-resource-count">
                      {formatInt(mcpInfo.resource_count)}
                    </strong>
                  </div>
                  <div className="mcp-stat-tile">
                    <span className="field-hint">{t("mcp-templates-label")}</span>
                    <strong className="mono-num" data-testid="mcp-resource-template-count">
                      {formatInt(mcpInfo.resource_template_count ?? 12)}
                    </strong>
                  </div>
                  <div className="mcp-stat-tile">
                    <span className="field-hint">{t("mcp-prompts-label")}</span>
                    <strong className="mono-num" data-testid="mcp-prompt-count">
                      {formatInt(mcpInfo.prompt_count)}
                    </strong>
                  </div>
                </div>
              </section>

              <section className="settings-card" data-testid="mcp-toolset-card">
                <div className="settings-card-head">
                  <h3>{t("settings-mcp-table-title")}</h3>
                  <p className="field-hint">{t("settings-mcp-table-desc")}</p>
                </div>

                <table className="mcp-toolset-table" data-testid="mcp-toolset-table">
                  <thead>
                    <tr>
                      <th scope="col">{t("settings-mcp-table-col-profile")}</th>
                      <th scope="col" className="mcp-toolset-col-tools">{t("settings-mcp-table-col-tools")}</th>
                      <th scope="col">{t("settings-mcp-table-col-summary")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {MCP_TOOLSET_PROFILES.map((profile) => (
                      <tr key={profile.id} data-testid={`mcp-toolset-row-${profile.id}`}>
                        <td>
                          <span className="mcp-toolset-profile-pill">{profile.id}</span>
                        </td>
                        <td className="mcp-toolset-count mono-num">
                          {t("settings-mcp-table-tools-count", {
                            count: formatInt(profile.toolCount),
                          })}
                        </td>
                        <td>{t(profile.descKey)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <p className="field-hint" data-testid="mcp-toolset-note">
                  {t("settings-mcp-table-note")}
                </p>
              </section>

              <section className="settings-card" data-testid="mcp-scopes-card">
                <div className="settings-card-head">
                  <h3>{t("mcp-scopes-title")}</h3>
                  <p className="field-hint">{t("mcp-scopes-desc")}</p>
                </div>

                <div className="mcp-scopes-grid" data-testid="mcp-scopes-summary">
                  <div className="mcp-scopes-group" data-testid="mcp-default-scopes">
                    {(mcpInfo.default_scopes ?? ["ledger:read", "ledger:write"]).map((scope) => {
                      const descKey = MCP_SCOPE_DESC_KEYS[scope];
                      return (
                        <div
                          key={scope}
                          className="mcp-scope-row"
                          data-testid={`mcp-scope-row-${scope}`}
                        >
                          <div className="mcp-scope-row-main">
                            <span className="mcp-scope-pill mcp-scope-pill--default">{scope}</span>
                            {descKey && <span className="field-hint">{t(descKey)}</span>}
                          </div>
                          <span
                            className="badge badge--fresh"
                            data-testid={`mcp-scope-badge-${scope}`}
                          >
                            {t("settings-mcp-scope-default-on")}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                  <div className="mcp-scopes-group" data-testid="mcp-opt-in-scopes">
                    {(
                      mcpInfo.opt_in_scopes ?? ["ledger:secrets", "ledger:delete", "ledger:admin"]
                    ).map((scope) => {
                      const descKey = MCP_SCOPE_DESC_KEYS[scope];
                      return (
                        <div
                          key={scope}
                          className="mcp-scope-row"
                          data-testid={`mcp-scope-row-${scope}`}
                        >
                          <div className="mcp-scope-row-main">
                            <span className="mcp-scope-pill mcp-scope-pill--opt-in">{scope}</span>
                            {descKey && <span className="field-hint">{t(descKey)}</span>}
                          </div>
                          <span
                            className="badge badge--aging"
                            data-testid={`mcp-scope-badge-${scope}`}
                          >
                            {t("settings-mcp-scope-optin-off")}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>
                <p className="field-hint">{t("mcp-scopes-flags-hint")}</p>
              </section>

              <section className="settings-card" data-testid="mcp-oauth-card">
                <div className="row-between">
                  <div className="settings-card-head">
                    <h3>{t("mcp-oauth-title")}</h3>
                    <p className="field-hint">{t("mcp-oauth-desc")}</p>
                  </div>
                  <button
                    type="button"
                    className={
                      copiedTarget === "oauth"
                        ? "btn-sm mcp-copy-btn mcp-copy-btn--copied"
                        : "btn-sm mcp-copy-btn"
                    }
                    data-testid="mcp-copy-oauth-btn"
                    onClick={() =>
                      void handleCopySnippet("oauth", oauthDiscoveryUrl, t("mcp-oauth-discovery-label"))
                    }
                  >
                    {copiedTarget === "oauth" ? t("settings-mcp-copied") : t("secret-copy")}
                  </button>
                </div>

                <div className="secret-box">
                  <div className="secret-row">
                    <span className="field-label">{t("mcp-oauth-discovery-label")}</span>
                    <span className="mono" data-testid="mcp-oauth-discovery-url">
                      {oauthDiscoveryUrl}
                    </span>
                  </div>
                </div>
              </section>

              <section className="settings-card" data-testid="mcp-clients-card">
                <div className="row-between">
                  <div className="settings-card-head">
                    <h3>{t("mcp-clients-title")}</h3>
                    <p className="field-hint">{t("mcp-clients-desc")}</p>
                  </div>
                  <button
                    type="button"
                    className={
                      copiedTarget === "client"
                        ? "btn-sm mcp-copy-btn mcp-copy-btn--copied"
                        : "btn-sm mcp-copy-btn"
                    }
                    data-testid="mcp-copy-client-snippet-btn"
                    onClick={() =>
                      void handleCopySnippet("client", clientSnippetJson, t("mcp-clients-title"))
                    }
                  >
                    {copiedTarget === "client" ? t("settings-mcp-copied") : t("mcp-copy-config")}
                  </button>
                </div>

                <TabBar
                  ariaLabel={t("mcp-clients-title")}
                  activeTab={mcpClientTab}
                  tabs={[
                    { id: "claude" as const, label: t("mcp-client-claude"), testId: "mcp-client-tab-claude" },
                    { id: "chatgpt" as const, label: t("mcp-client-chatgpt"), testId: "mcp-client-tab-chatgpt" },
                    { id: "gemini" as const, label: t("mcp-client-gemini"), testId: "mcp-client-tab-gemini" },
                    { id: "grok" as const, label: t("mcp-client-grok"), testId: "mcp-client-tab-grok" },
                  ]}
                  onSelect={setMcpClientTab}
                />

                <pre className="mcp-code-block mono" data-testid="mcp-client-snippet-json">
                  {clientSnippetJson}
                </pre>
              </section>

              <section className="settings-card">
                <div className="row-between">
                  <div className="settings-card-head">
                    <h3>{t("mcp-remote-title")}</h3>
                    <p className="field-hint">{t("mcp-remote-desc")}</p>
                  </div>
                  <button
                    type="button"
                    className={
                      copiedTarget === "remote"
                        ? "btn-sm mcp-copy-btn mcp-copy-btn--copied"
                        : "btn-sm mcp-copy-btn"
                    }
                    data-testid="mcp-copy-remote-config-btn"
                    onClick={() =>
                      void handleCopySnippet("remote", remoteConfigJson, t("mcp-remote-title"))
                    }
                  >
                    {copiedTarget === "remote" ? t("settings-mcp-copied") : t("mcp-copy-config")}
                  </button>
                </div>

                <div className="secret-box">
                  <div className="secret-row">
                    <span className="field-label">{t("mcp-endpoint-label")}</span>
                    <div className="mcp-inline-copy-value">
                      <span className="mono" data-testid="mcp-remote-endpoint">
                        {remoteEndpointUrl}
                      </span>
                      <button
                        type="button"
                        className={
                          copiedTarget === "remote-url"
                            ? "btn-sm mcp-copy-btn mcp-copy-btn--copied"
                            : "btn-sm mcp-copy-btn"
                        }
                        data-testid="mcp-copy-remote-url-btn"
                        onClick={() =>
                          void handleCopySnippet(
                            "remote-url",
                            remoteEndpointUrl,
                            t("mcp-endpoint-label"),
                          )
                        }
                      >
                        {copiedTarget === "remote-url"
                          ? t("settings-mcp-copied")
                          : t("settings-mcp-copy-url")}
                      </button>
                    </div>
                  </div>
                  <div className="secret-row secret-row--bordered">
                    <span className="field-label">{t("mcp-path-label")}</span>
                    <span className="mono" data-testid="mcp-remote-path">
                      {mcpInfo.remote_mcp_path}
                    </span>
                  </div>
                </div>

                <pre className="mcp-code-block mono" data-testid="mcp-remote-config-json">
                  {remoteConfigJson}
                </pre>
              </section>

              <section className="settings-card">
                <div className="row-between">
                  <div className="settings-card-head">
                    <h3>{t("mcp-stdio-title")}</h3>
                    <p className="field-hint">{t("mcp-stdio-desc")}</p>
                  </div>
                  <button
                    type="button"
                    className={
                      copiedTarget === "stdio"
                        ? "btn-sm mcp-copy-btn mcp-copy-btn--copied"
                        : "btn-sm mcp-copy-btn"
                    }
                    data-testid="mcp-copy-stdio-config-btn"
                    onClick={() =>
                      void handleCopySnippet("stdio", stdioConfigJson, t("mcp-stdio-title"))
                    }
                  >
                    {copiedTarget === "stdio" ? t("settings-mcp-copied") : t("mcp-copy-config")}
                  </button>
                </div>

                <div className="secret-box">
                  <div className="secret-row">
                    <span className="field-label">{t("mcp-command-label")}</span>
                    <div className="mcp-inline-copy-value">
                      <span className="mono" data-testid="mcp-stdio-command">
                        {mcpInfo.stdio_command}
                      </span>
                      <button
                        type="button"
                        className={
                          copiedTarget === "stdio-cmd"
                            ? "btn-sm mcp-copy-btn mcp-copy-btn--copied"
                            : "btn-sm mcp-copy-btn"
                        }
                        data-testid="mcp-copy-stdio-cmd-btn"
                        onClick={() =>
                          void handleCopySnippet(
                            "stdio-cmd",
                            mcpInfo.stdio_command,
                            t("mcp-command-label"),
                          )
                        }
                      >
                        {copiedTarget === "stdio-cmd"
                          ? t("settings-mcp-copied")
                          : t("settings-mcp-copy-command")}
                      </button>
                    </div>
                  </div>
                </div>

                <pre className="mcp-code-block mono" data-testid="mcp-stdio-config-json">
                  {stdioConfigJson}
                </pre>
              </section>
            </div>
          </div>
        )}

        {activeBlade === "about" && (
          <AboutPages
            client={client}
            info={aboutInfo}
            subView={aboutSubView}
            onChangeSubView={setAboutSubView}
            unlocked={unlocked}
            bookMode={bookMode}
            onLockedError={onLockedError}
            onOpenShortcuts={onOpenShortcuts}
          />
        )}
      </main>
    </div>
  );
});
