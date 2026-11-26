import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { FluentBundle, FluentResource, type FluentVariable } from "@fluent/bundle";
import enFtl from "@locales/en/caishen.ftl?raw";
import thFtl from "@locales/th/caishen.ftl?raw";
import type { MessageArgs, MessageId } from "./keys";
import {
  formatCivilDate,
  formatMoneyExact,
  formatUtilization,
  sanitizeMoneyInputForParse,
} from "./format";
import type { MinorUnitsString } from "@/ipc/types";

export const SUPPORTED_LOCALES = ["en", "th"] as const;
export type LocaleCode = (typeof SUPPORTED_LOCALES)[number];

interface LocaleSpec {
  readonly code: LocaleCode;
  readonly dir: "ltr" | "rtl";
  readonly ftl: string;
}

const LOCALE_SPECS: Record<LocaleCode, LocaleSpec> = {
  en: { code: "en", dir: "ltr", ftl: enFtl },
  th: { code: "th", dir: "ltr", ftl: thFtl },
};

function buildBundle(code: LocaleCode): FluentBundle {
  const bundle = new FluentBundle(code, { useIsolating: false });
  const resource = new FluentResource(LOCALE_SPECS[code].ftl);
  const errors = bundle.addResource(resource);
  if (errors.length > 0) {
    throw new Error(`Fluent parse error in locale '${code}': ${errors[0]?.message ?? "unknown"}`);
  }
  return bundle;
}

const BUNDLES: Record<LocaleCode, FluentBundle> = {
  en: buildBundle("en"),
  th: buildBundle("th"),
};

export function resolveLocale(tag: string | null | undefined): LocaleCode {
  if (!tag || tag === "system") {
    const navLang =
      typeof navigator !== "undefined" && navigator.language
        ? navigator.language.toLowerCase()
        : "en";
    if (navLang.startsWith("th")) {
      return "th";
    }
    return "en";
  }
  const normalized = tag.trim().toLowerCase().replace("_", "-");
  if (normalized === "th" || normalized.startsWith("th-")) {
    return "th";
  }
  return "en";
}

export function getLocaleDirection(code: LocaleCode): "ltr" | "rtl" {
  return LOCALE_SPECS[code].dir;
}

export function translateMessage<K extends MessageId>(
  locale: LocaleCode,
  id: K,
  vars?: MessageArgs<K>,
): string {
  const primary = BUNDLES[locale];
  const fallback = BUNDLES.en;

  const formatFrom = (bundle: FluentBundle): string | null => {
    const msg = bundle.getMessage(id);
    if (!msg?.value) {
      return null;
    }
    const errors: Error[] = [];
    const formatted = bundle.formatPattern(
      msg.value,
      vars as Record<string, FluentVariable> | undefined,
      errors,
    );
    return formatted;
  };

  return formatFrom(primary) ?? formatFrom(fallback) ?? id;
}

export function errorCodeToMessageId(code: string): MessageId | null {
  const kebab = code.trim().toLowerCase().replace(/_/g, "-");
  const candidate = `error-${kebab}` as MessageId;
  if (BUNDLES.en.hasMessage(candidate)) {
    return candidate;
  }
  return null;
}

export interface I18nContextValue {
  locale: LocaleCode;
  dir: "ltr" | "rtl";
  setLocale: (next: LocaleCode) => void;
  t: <K extends MessageId>(
    id: K,
    ...args: MessageArgs<K> extends undefined ? [] : [MessageArgs<K>]
  ) => string;
  formatError: (code: string) => string;
  formatMoney: (
    minorUnits: MinorUnitsString | null | undefined,
    currencyCode: string,
    scale: number,
  ) => string;
  formatDate: (isoDate: string | null | undefined) => string;
  formatPercent: (ratio: number | null | undefined) => string;
  sanitizeMoneyInput: (raw: string) => string;
}

const I18nContext = createContext<I18nContextValue | null>(null);

export interface I18nProviderProps {
  initialLocale?: string;
  onLocaleChange?: (locale: LocaleCode) => void;
  children: ReactNode;
}

export function I18nProvider({
  initialLocale = "en",
  onLocaleChange,
  children,
}: I18nProviderProps) {
  const [locale, setLocaleState] = useState<LocaleCode>(() => resolveLocale(initialLocale));

  const dir = getLocaleDirection(locale);

  useEffect(() => {
    if (typeof document !== "undefined") {
      document.documentElement.lang = locale;
      document.documentElement.dir = dir;
    }
  }, [locale, dir]);

  const setLocale = useCallback(
    (next: LocaleCode) => {
      setLocaleState(next);
      onLocaleChange?.(next);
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
    (code: string): string => {
      const msgId = errorCodeToMessageId(code);
      if (msgId && msgId !== "error-unknown") {
        return translateMessage(locale, msgId);
      }
      return translateMessage(locale, "error-unknown", { code });
    },
    [locale],
  );

  const formatMoney = useCallback(
    (minorUnits: MinorUnitsString | null | undefined, currencyCode: string, scale: number) =>
      formatMoneyExact(
        minorUnits,
        currencyCode,
        scale,
        locale,
        translateMessage(locale, "balance-unknown-dash"),
      ),
    [locale],
  );

  const formatDate = useCallback(
    (isoDate: string | null | undefined) =>
      formatCivilDate(isoDate, locale, translateMessage(locale, "balance-unknown-dash")),
    [locale],
  );

  const formatPercent = useCallback(
    (ratio: number | null | undefined) =>
      formatUtilization(ratio, locale, translateMessage(locale, "balance-unknown-dash")),
    [locale],
  );

  const sanitizeMoneyInput = useCallback(
    (raw: string) => sanitizeMoneyInputForParse(raw, locale),
    [locale],
  );

  const value = useMemo<I18nContextValue>(
    () => ({
      locale,
      dir,
      setLocale,
      t,
      formatError,
      formatMoney,
      formatDate,
      formatPercent,
      sanitizeMoneyInput,
    }),
    [locale, dir, setLocale, t, formatError, formatMoney, formatDate, formatPercent, sanitizeMoneyInput],
  );

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nContextValue {
  const ctx = useContext(I18nContext);
  if (!ctx) {
    throw new Error("useI18n must be used within an I18nProvider");
  }
  return ctx;
}
