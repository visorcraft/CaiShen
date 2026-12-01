import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { FluentBundle, FluentResource, type FluentVariable } from "@fluent/bundle";
import { BoundedLruCache } from "./cache";
import type { MessageArgs, MessageId } from "./keys";
import {
  formatCivilDate,
  formatInteger,
  formatMoneyExact,
  formatUtilization,
  sanitizeMoneyInputForParse,
} from "./format";
import type { DateDisplayFormat, MinorUnitsString } from "@/ipc/types";

const RTL_LANGUAGE_SUBTAGS = new Set(["ar", "dv", "fa", "he", "iw", "ps", "sd", "ug", "ur", "yi"]);

function detectDirectionForLocale(tag: string): "ltr" | "rtl" {
  const primary = tag.trim().toLowerCase().replace(/_/g, "-").split("-")[0] ?? "en";
  return RTL_LANGUAGE_SUBTAGS.has(primary) ? "rtl" : "ltr";
}

// Dynamically discover every Fluent locale catalog under `locales/<bcp47>/caishen.ftl`.
const DISCOVERED_CATALOGS = import.meta.glob<string>("../../../locales/*/caishen.ftl", {
  query: "?raw",
  import: "default",
  eager: true,
});

interface LocaleSpec {
  readonly code: string;
  readonly dir: "ltr" | "rtl";
  readonly ftl: string;
}

function loadLocaleSpecs(): {
  codes: readonly string[];
  specs: Record<string, LocaleSpec>;
} {
  const specs: Record<string, LocaleSpec> = {};
  for (const [filePath, ftl] of Object.entries(DISCOVERED_CATALOGS)) {
    const match = /\/locales\/([^/]+)\/caishen\.ftl$/i.exec(filePath.replace(/\\/g, "/"));
    if (!match?.[1]) {
      continue;
    }
    const code = match[1].trim();
    if (!code) {
      continue;
    }
    specs[code] = {
      code,
      dir: detectDirectionForLocale(code),
      ftl,
    };
  }

  const codes = Object.keys(specs).sort((a, b) => {
    if (a === "en") return -1;
    if (b === "en") return 1;
    return a.localeCompare(b);
  });

  return { codes, specs };
}

const { codes: DISCOVERED_LOCALE_CODES, specs: LOCALE_SPECS } = loadLocaleSpecs();

const MAX_CACHED_LOCALES = 8;
const MAX_CACHED_KEYS_PER_LOCALE = 2048;
const MAX_DISPLAY_NAMES_CACHE = 32;

const BUNDLES: Partial<Record<string, FluentBundle>> = {};
const staticTranslationCache = new BoundedLruCache<string, BoundedLruCache<string, string>>(
  MAX_CACHED_LOCALES,
);
const displayNamesCache = new BoundedLruCache<string, Intl.DisplayNames | null>(
  MAX_DISPLAY_NAMES_CACHE,
);

function getBundle(code: string): FluentBundle | undefined {
  const existing = BUNDLES[code];
  if (existing) {
    return existing;
  }
  const spec = LOCALE_SPECS[code];
  if (!spec) {
    return undefined;
  }
  const bundle = new FluentBundle(code, { useIsolating: false });
  const resource = new FluentResource(spec.ftl);
  const errors = bundle.addResource(resource);
  if (errors.length > 0) {
    throw new Error(`Fluent parse error in locale '${code}': ${errors[0]?.message ?? "unknown"}`);
  }
  BUNDLES[code] = bundle;
  return bundle;
}

function getCachedDisplayNames(code: string): Intl.DisplayNames | null {
  if (displayNamesCache.has(code)) {
    return displayNamesCache.get(code) ?? null;
  }
  try {
    if (typeof Intl !== "undefined" && typeof Intl.DisplayNames === "function") {
      const instance = new Intl.DisplayNames([code], { type: "language" });
      displayNamesCache.set(code, instance);
      return instance;
    }
  } catch {
    // Fall back to null
  }
  displayNamesCache.set(code, null);
  return null;
}

export const SUPPORTED_LOCALES: readonly string[] = DISCOVERED_LOCALE_CODES;
export type LocaleCode = string;

function matchDiscoveredLocale(tag: string): LocaleCode | null {
  const normalized = tag.trim().toLowerCase().replace(/_/g, "-");
  if (!normalized) {
    return null;
  }
  // 1. Exact case-insensitive match
  const exact = SUPPORTED_LOCALES.find((c) => c.toLowerCase() === normalized);
  if (exact) {
    return exact;
  }
  // 2. Primary language subtag match (e.g. "th-TH" -> "th", "en-US" -> "en")
  const primarySubtag = normalized.split("-")[0] ?? "";
  if (primarySubtag) {
    const bySubtag = SUPPORTED_LOCALES.find(
      (c) => c.toLowerCase().split("-")[0] === primarySubtag,
    );
    if (bySubtag) {
      return bySubtag;
    }
  }
  return null;
}

export function resolveLocale(tag: string | null | undefined): LocaleCode {
  if (!tag || tag.trim().toLowerCase() === "system") {
    if (typeof navigator !== "undefined") {
      const candidates = [
        ...(Array.isArray(navigator.languages) ? navigator.languages : []),
        ...(navigator.language ? [navigator.language] : []),
      ];
      for (const candidate of candidates) {
        const matched = matchDiscoveredLocale(candidate);
        if (matched) {
          return matched;
        }
      }
    }
    return SUPPORTED_LOCALES.includes("en") ? "en" : (SUPPORTED_LOCALES[0] ?? "en");
  }
  return (
    matchDiscoveredLocale(tag) ??
    (SUPPORTED_LOCALES.includes("en") ? "en" : (SUPPORTED_LOCALES[0] ?? "en"))
  );
}

/**
 * Normalizes a persisted language preference while preserving `"system"`
 * instead of overwriting it with the currently resolved OS locale.
 */
export function normalizeLanguagePreference(tag: string | null | undefined): string {
  if (!tag || tag.trim().toLowerCase() === "system") {
    return "system";
  }
  return resolveLocale(tag);
}

export function getLocaleDirection(code: LocaleCode): "ltr" | "rtl" {
  return LOCALE_SPECS[code]?.dir ?? detectDirectionForLocale(code);
}

/**
 * Formats a Fluent message from `primary`, falling back to `fallback` whenever
 * the message is missing OR `formatPattern` emits any runtime errors.
 */
export function formatMessageFromBundles(
  primary: FluentBundle | undefined,
  fallback: FluentBundle | undefined,
  id: string,
  vars?: Record<string, FluentVariable>,
): string {
  const formatFrom = (bundle: FluentBundle | undefined): string | null => {
    if (!bundle) {
      return null;
    }
    const msg = bundle.getMessage(id);
    if (!msg?.value) {
      return null;
    }
    const errors: Error[] = [];
    const formatted = bundle.formatPattern(msg.value, vars, errors);
    if (errors.length > 0) {
      return null;
    }
    return formatted;
  };

  return formatFrom(primary) ?? formatFrom(fallback) ?? id;
}

export function translateMessage<K extends MessageId>(
  locale: LocaleCode,
  id: K,
  vars?: MessageArgs<K>,
): string {
  const hasVars = vars !== undefined && Object.keys(vars).length > 0;
  if (!hasVars) {
    let localeCache = staticTranslationCache.get(locale);
    if (!localeCache) {
      localeCache = new BoundedLruCache<string, string>(MAX_CACHED_KEYS_PER_LOCALE);
      staticTranslationCache.set(locale, localeCache);
    }
    const cached = localeCache.get(id);
    if (cached !== undefined) {
      return cached;
    }
    const primary = getBundle(locale);
    const fallback = locale === "en" ? primary : getBundle("en");
    const formatted = formatMessageFromBundles(primary, fallback, id, undefined);
    localeCache.set(id, formatted);
    return formatted;
  }

  const primary = getBundle(locale);
  const fallback = locale === "en" ? primary : getBundle("en");
  return formatMessageFromBundles(
    primary,
    fallback,
    id,
    vars as Record<string, FluentVariable>,
  );
}

/**
 * Returns a localized display label for any dynamically discovered locale code.
 * Uses `settings-language-<code>` when present in the Fluent catalog, otherwise
 * falls back to `Intl.DisplayNames`.
 */
export function getLocaleDisplayName(code: LocaleCode, activeLocale: LocaleCode): string {
  const msgId = `settings-language-${code.toLowerCase()}`;
  const activeBundle = getBundle(activeLocale);
  const enBundle = activeLocale === "en" ? activeBundle : getBundle("en");
  if (activeBundle?.hasMessage(msgId) || enBundle?.hasMessage(msgId)) {
    return formatMessageFromBundles(activeBundle, enBundle, msgId);
  }
  try {
    const display = getCachedDisplayNames(code)?.of(code);
    if (display) {
      return display;
    }
  } catch {
    // Fall back to raw BCP-47 tag
  }
  return code;
}

export function errorCodeToMessageId(code: string): MessageId | null {
  const normalized = code
    .trim()
    .toLowerCase()
    .replace(/_/g, "-")
    .replace(/^error-/, "");
  if (!normalized) {
    return null;
  }
  const candidate = `error-${normalized}` as MessageId;
  if (getBundle("en")?.hasMessage(candidate)) {
    return candidate;
  }
  return null;
}

export interface I18nContextValue {
  locale: LocaleCode;
  dir: "ltr" | "rtl";
  dateFormat: DateDisplayFormat;
  supportedLocales: readonly LocaleCode[];
  setLocale: (next: LocaleCode) => void;
  t: <K extends MessageId>(
    id: K,
    ...args: MessageArgs<K> extends undefined ? [] : [MessageArgs<K>]
  ) => string;
  formatError: (code: string, details?: Record<string, unknown>) => string;
  formatMoney: (
    minorUnits: MinorUnitsString | null | undefined,
    currencyCode: string,
    scale: number,
  ) => string;
  formatDate: (isoDate: string | null | undefined) => string;
  formatInt: (value: number | bigint | string | null | undefined) => string;
  formatPercent: (ratio: number | string | null | undefined) => string;
  sanitizeMoneyInput: (raw: string) => string;
}

const I18nContext = createContext<I18nContextValue | null>(null);

export interface I18nProviderProps {
  initialLocale?: string;
  dateFormat?: DateDisplayFormat;
  onLocaleChange?: (locale: LocaleCode) => void;
  children: ReactNode;
}

export function I18nProvider({
  initialLocale = "en",
  dateFormat = "locale",
  onLocaleChange,
  children,
}: I18nProviderProps) {
  const [locale, setLocaleState] = useState<LocaleCode>(() => resolveLocale(initialLocale));
  const prevInitialLocaleRef = useRef(initialLocale);

  useEffect(() => {
    if (prevInitialLocaleRef.current !== initialLocale) {
      prevInitialLocaleRef.current = initialLocale;
      setLocaleState(resolveLocale(initialLocale));
    }
  }, [initialLocale]);

  const dir = getLocaleDirection(locale);

  useEffect(() => {
    if (typeof document !== "undefined") {
      document.documentElement.lang = locale;
      document.documentElement.dir = dir;
    }
  }, [locale, dir]);

  const setLocale = useCallback(
    (next: LocaleCode) => {
      const resolved = resolveLocale(next);
      setLocaleState(resolved);
      onLocaleChange?.(resolved);
    },
    [onLocaleChange],
  );

  const t = useCallback(
    <K extends MessageId>(
      id: K,
      ...args: MessageArgs<K> extends undefined ? [] : [MessageArgs<K>]
    ): string => translateMessage(locale, id, args[0] as MessageArgs<K>),
    [locale],
  );

  const formatError = useCallback(
    (code: string, details?: Record<string, unknown>): string => {
      const trimmed = typeof code === "string" ? code.trim() : "";
      if (!trimmed) {
        return translateMessage(locale, "error-internal");
      }
      const msgId = errorCodeToMessageId(trimmed);
      if (msgId === "error-rate-limited") {
        const retryAfter = details?.retry_after_secs;
        if (typeof retryAfter === "number" && Number.isSafeInteger(retryAfter) && retryAfter > 0) {
          return translateMessage(locale, "rate-limited-retry-after", { seconds: retryAfter });
        }
        return translateMessage(locale, "error-rate-limited");
      }
      if (msgId && msgId !== "error-unknown") {
        return translateMessage(locale, msgId);
      }
      return translateMessage(locale, "error-unknown", { code: trimmed });
    },
    [locale],
  );

  const unknownDash = useMemo(
    () => translateMessage(locale, "balance-unknown-dash"),
    [locale],
  );

  const formatMoney = useCallback(
    (minorUnits: MinorUnitsString | null | undefined, currencyCode: string, scale: number) =>
      formatMoneyExact(minorUnits, currencyCode, scale, locale, unknownDash),
    [locale, unknownDash],
  );

  const formatDate = useCallback(
    (isoDate: string | null | undefined) =>
      formatCivilDate(isoDate, locale, unknownDash, dateFormat),
    [locale, unknownDash, dateFormat],
  );

  const formatInt = useCallback(
    (value: number | bigint | string | null | undefined) => formatInteger(locale, value),
    [locale],
  );

  const formatPercent = useCallback(
    (ratio: number | string | null | undefined) => formatUtilization(ratio, locale, unknownDash),
    [locale, unknownDash],
  );

  const sanitizeMoneyInput = useCallback(
    (raw: string) => sanitizeMoneyInputForParse(raw, locale),
    [locale],
  );

  const value = useMemo<I18nContextValue>(
    () => ({
      locale,
      dir,
      dateFormat,
      supportedLocales: SUPPORTED_LOCALES,
      setLocale,
      t,
      formatError,
      formatMoney,
      formatDate,
      formatInt,
      formatPercent,
      sanitizeMoneyInput,
    }),
    [
      locale,
      dir,
      dateFormat,
      setLocale,
      t,
      formatError,
      formatMoney,
      formatDate,
      formatInt,
      formatPercent,
      sanitizeMoneyInput,
    ],
  );

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useOptionalI18n(): I18nContextValue | null {
  return useContext(I18nContext);
}

export function useI18n(): I18nContextValue {
  const ctx = useContext(I18nContext);
  if (!ctx) {
    throw new Error("useI18n must be used within an I18nProvider");
  }
  return ctx;
}
