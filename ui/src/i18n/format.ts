import type { DateDisplayFormat, MinorUnitsString } from "@/ipc/types";
import { BoundedLruCache } from "./cache";
import type { MessageArgs } from "./keys";

const ISO_CURRENCY_SCALES: Record<string, number> = {
  USD: 2,
  THB: 2,
  EUR: 2,
  GBP: 2,
  CAD: 2,
  AUD: 2,
  CHF: 2,
  SGD: 2,
  HKD: 2,
  CNY: 2,
  // ISO 4217 0-decimal currencies (kept in parity with caishen-core::money::default_iso_scale)
  BIF: 0,
  CLP: 0,
  DJF: 0,
  GNF: 0,
  ISK: 0,
  JPY: 0,
  KMF: 0,
  KRW: 0,
  PYG: 0,
  RWF: 0,
  UGX: 0,
  UYI: 0,
  VND: 0,
  VUV: 0,
  XAF: 0,
  XOF: 0,
  XPF: 0,
  // ISO 4217 3-decimal currencies
  BHD: 3,
  IQD: 3,
  JOD: 3,
  KWD: 3,
  LYD: 3,
  OMR: 3,
  TND: 3,
  // ISO 4217 4-decimal currencies
  CLF: 4,
  UYW: 4,
};

const MAX_CURRENCY_SCALE = 18;
const I64_MIN = -9223372036854775808n;
const I64_MAX = 9223372036854775807n;
const MAX_MONEY_INPUT_LENGTH = 128;
const MAX_RATE_INPUT_LENGTH = 64;
export const MAX_INVALID_PASTE_DISPLAY_LENGTH = 256;

const isoCurrencyCache = new BoundedLruCache<string, boolean>(256);
const numberFormatCache = new BoundedLruCache<string, Intl.NumberFormat>(128);
const integerFormatCache = new BoundedLruCache<string, Intl.NumberFormat>(32);
const dateFormatCache = new BoundedLruCache<string, Intl.DateTimeFormat>(32);
const percentFormatCache = new BoundedLruCache<string, Intl.NumberFormat>(32);
const decimalSepCache = new BoundedLruCache<string, string>(64);
const collatorCache = new BoundedLruCache<string, Intl.Collator>(32);

function isStringNumericLiteral(value: string): value is Intl.StringNumericLiteral {
  return /^[+-]?\d+(?:\.\d+)?$/.test(value);
}

/**
 * Strictly parses a signed base-10 integer string into `bigint`.
 * Rejects blank strings (where JS `BigInt("") === 0n`) and non-decimal prefixes (`0x`, `0b`, `0o`).
 */
export function parseStrictBigInt(raw: string): bigint | null {
  const trimmed = raw.trim();
  if (!/^[+-]?\d+$/.test(trimmed)) {
    return null;
  }
  return BigInt(trimmed);
}

export function getCachedCollator(locale: string): Intl.Collator {
  let collator = collatorCache.get(locale);
  if (!collator) {
    collator = new Intl.Collator(locale);
    collatorCache.set(locale, collator);
  }
  return collator;
}

export function formatInteger(
  locale: string,
  value: number | bigint | string | null | undefined,
): string {
  if (value === null || value === undefined || value === "") {
    return "";
  }
  if (typeof value === "number") {
    if (!Number.isFinite(value)) {
      return "";
    }
    value = Object.is(value, -0) ? 0 : value;
  }
  let formatter = integerFormatCache.get(locale);
  if (!formatter) {
    formatter = new Intl.NumberFormat(locale);
    integerFormatCache.set(locale, formatter);
  }
  if (typeof value === "string") {
    if (value.trim() === "") {
      return "";
    }
    const parsed = parseStrictBigInt(value);
    if (parsed === null) {
      return value;
    }
    return formatter.format(parsed);
  }
  return formatter.format(value);
}

export function defaultCurrencyScale(currencyCode: string): number {
  const upper = currencyCode.trim().toUpperCase();
  return ISO_CURRENCY_SCALES[upper] ?? 2;
}

/**
 * Converts a decimal integer string of minor units + currency scale into an
 * exact decimal string using BigInt arithmetic (NEVER JS `number` / float).
 *
 * Examples:
 *   minorUnitsToDecimalString("100000", 2) -> "1000.00"
 *   minorUnitsToDecimalString("-5", 2)     -> "-0.05"
 *   minorUnitsToDecimalString("900719925474099312", 2) -> "9007199254740993.12"
 */
export function minorUnitsToDecimalString(
  minorUnits: MinorUnitsString,
  scale: number,
): string {
  const value = parseStrictBigInt(minorUnits);
  if (value === null) {
    throw new SyntaxError(`Invalid integer minor units: ${minorUnits}`);
  }
  const negative = value < 0n;
  const abs = negative ? -value : value;
  const digits = abs.toString();

  if (scale <= 0) {
    return `${negative ? "-" : ""}${digits}`;
  }

  const padded = digits.padStart(scale + 1, "0");
  const intPart = padded.slice(0, padded.length - scale);
  const fracPart = padded.slice(padded.length - scale);
  return `${negative ? "-" : ""}${intPart}.${fracPart}`;
}

function getCurrencyFormatter(
  locale: string,
  currencyCode: string,
  scale: number,
): Intl.NumberFormat | null {
  if (!/^[A-Z]{3}$/.test(currencyCode)) {
    return null;
  }
  const isoKey = `${locale}\0${currencyCode}`;
  const knownIso = isoCurrencyCache.get(isoKey);
  if (knownIso === false) {
    return null;
  }
  const key = `c\0${locale}\0${currencyCode}\0${scale}`;
  const cached = numberFormatCache.get(key);
  if (cached) {
    return cached;
  }
  try {
    const formatter = new Intl.NumberFormat(locale, {
      style: "currency",
      currency: currencyCode,
      minimumFractionDigits: scale,
      maximumFractionDigits: scale,
    });
    isoCurrencyCache.set(isoKey, true);
    numberFormatCache.set(key, formatter);
    return formatter;
  } catch {
    isoCurrencyCache.set(isoKey, false);
    return null;
  }
}

function getDecimalFormatter(locale: string, scale: number): Intl.NumberFormat {
  const key = `d\0${locale}\0${scale}`;
  let formatter = numberFormatCache.get(key);
  if (!formatter) {
    formatter = new Intl.NumberFormat(locale, {
      style: "decimal",
      minimumFractionDigits: scale,
      maximumFractionDigits: scale,
    });
    numberFormatCache.set(key, formatter);
  }
  return formatter;
}

/**
 * Formats integer minor units (as a decimal string) for display using
 * `BigInt` -> exact decimal string -> ES2023 `Intl.NumberFormat.format(decimalString)`.
 * Never converts money to JS `number` or binary float.
 */
export function formatMoneyExact(
  minorUnits: MinorUnitsString | null | undefined,
  currencyCode: string,
  scale: number,
  locale: string,
  unknownFallback = "-",
): string {
  if (minorUnits === null || minorUnits === undefined || minorUnits.trim() === "") {
    return unknownFallback;
  }

  const upperCode = currencyCode.trim().toUpperCase();
  const safeScale =
    Number.isInteger(scale) && scale >= 0 && scale <= MAX_CURRENCY_SCALE
      ? scale
      : defaultCurrencyScale(upperCode);

  let decimalStr: string;
  try {
    decimalStr = minorUnitsToDecimalString(minorUnits, safeScale);
  } catch {
    return unknownFallback;
  }
  if (!isStringNumericLiteral(decimalStr)) {
    return unknownFallback;
  }

  const currencyFormatter = getCurrencyFormatter(locale, upperCode, safeScale);
  if (currencyFormatter) {
    // ES2023 StringNumericLiteral overload preserves arbitrary BigInt decimal precision.
    return currencyFormatter.format(decimalStr);
  }

  const decimalFormatter = getDecimalFormatter(locale, safeScale);
  return `${decimalFormatter.format(decimalStr)} ${upperCode}`;
}

/**
 * Formats an exact decimal input value for editing (no currency symbol or thousands separators).
 */
export function minorUnitsToEditableString(
  minorUnits: MinorUnitsString | null | undefined,
  scale: number,
): string {
  if (minorUnits === null || minorUnits === undefined || minorUnits.trim() === "") {
    return "";
  }
  const safeScale =
    Number.isInteger(scale) && scale >= 0 && scale <= MAX_CURRENCY_SCALE ? scale : 2;
  try {
    return minorUnitsToDecimalString(minorUnits, safeScale);
  } catch {
    return "";
  }
}

export type LocalMinorParseResult =
  | { ok: true; minorUnits: MinorUnitsString }
  | { ok: false; error: "invalid_money" | "overflow" };

/**
 * Parses a normalized ASCII decimal string into exact signed 64-bit minor units
 * using BigInt arithmetic only (ZERO binary floats), matching `caishen-core::parse_minor_units`.
 */
export function parseSanitizedDecimalToMinor(
  normalized: string,
  scale: number,
): LocalMinorParseResult {
  if (!Number.isInteger(scale) || scale < 0 || scale > MAX_CURRENCY_SCALE) {
    return { ok: false, error: "invalid_money" };
  }
  const trimmed = normalized.trim();
  if (!trimmed || trimmed.length > MAX_MONEY_INPUT_LENGTH) {
    return { ok: false, error: "invalid_money" };
  }

  let negative = false;
  let rest = trimmed;
  if (rest.startsWith("-")) {
    negative = true;
    rest = rest.slice(1);
  } else if (rest.startsWith("+")) {
    rest = rest.slice(1);
  }

  if (!rest) {
    return { ok: false, error: "invalid_money" };
  }

  const dotIdx = rest.indexOf(".");
  let wholeStr: string;
  let fracStr: string;
  if (dotIdx === -1) {
    wholeStr = rest;
    fracStr = "";
  } else {
    if (rest.indexOf(".", dotIdx + 1) !== -1) {
      return { ok: false, error: "invalid_money" };
    }
    wholeStr = rest.slice(0, dotIdx);
    fracStr = rest.slice(dotIdx + 1);
  }

  if (wholeStr.length === 0 && fracStr.length === 0) {
    return { ok: false, error: "invalid_money" };
  }
  if (!/^\d*$/.test(wholeStr) || !/^\d*$/.test(fracStr)) {
    return { ok: false, error: "invalid_money" };
  }
  if (fracStr.length > scale) {
    return { ok: false, error: "invalid_money" };
  }

  const whole = wholeStr.length > 0 ? BigInt(wholeStr) : 0n;
  let mag = whole;
  if (scale > 0) {
    const fracPadded = fracStr.padEnd(scale, "0");
    const fracVal = BigInt(fracPadded);
    const pow10 = 10n ** BigInt(scale);
    mag = whole * pow10 + fracVal;
  }

  const signed = negative ? (mag === 0n ? 0n : -mag) : mag;
  if (signed < I64_MIN || signed > I64_MAX) {
    return { ok: false, error: "overflow" };
  }
  return { ok: true, minorUnits: signed.toString() };
}

export type MoneySanitizeFailureReason =
  | "multi_cell"
  | "invalid_grouping"
  | "invalid_format";

export type MoneySanitizeResult =
  | { ok: true; value: string }
  | { ok: false; raw: string; reason: MoneySanitizeFailureReason };

const STRICT_COMMA_GROUPS = /^\d{1,3}(?:,\d{3})+$/;
const STRICT_DOT_GROUPS = /^\d{1,3}(?:\.\d{3})+$/;
const STRICT_SPACE_GROUPS = /^\d{1,3}(?:[ \u00A0\u202F_]\d{3})+$/;
const STRICT_APOSTROPHE_GROUPS = /^\d{1,3}(?:['\u2019]\d{3})+$/;

function detectLocaleDecimalSeparator(uiLocale: string): string {
  const cached = decimalSepCache.get(uiLocale);
  if (cached !== undefined) {
    return cached;
  }
  try {
    const parts = new Intl.NumberFormat(uiLocale).formatToParts(1234.5);
    const dec = parts.find((p) => p.type === "decimal")?.value;
    if (dec) {
      decimalSepCache.set(uiLocale, dec);
      return dec;
    }
  } catch {
    // Fall back to '.'
  }
  decimalSepCache.set(uiLocale, ".");
  return ".";
}

function isHorizontalSpaceCode(code: number): boolean {
  return code === 0x20 || code === 0x00a0 || code === 0x202f;
}

export function normalizeThaiDigits(text: string): string {
  if (!/[\u0E50-\u0E59]/.test(text)) {
    return text;
  }
  return text.replace(/[\u0E50-\u0E59]/g, (ch) =>
    String.fromCharCode(0x30 + (ch.charCodeAt(0) - 0x0e50)),
  );
}

function trimHorizontalSpaces(s: string): string {
  let start = 0;
  let end = s.length;
  while (start < end && isHorizontalSpaceCode(s.charCodeAt(start))) {
    start += 1;
  }
  while (end > start && isHorizontalSpaceCode(s.charCodeAt(end - 1))) {
    end -= 1;
  }
  return start === 0 && end === s.length ? s : s.slice(start, end);
}

/**
 * Validates and sanitizes pasted or typed money input by stripping currency
 * symbols, currency codes, and valid locale thousands separators before
 * exact BigInt minor-unit conversion.
 *
 * Strictly rejects:
 * - Multi-cell pastes containing `\t`, `\r`, or `\n` (never concatenated into one number)
 * - Overly long strings (> MAX_MONEY_INPUT_LENGTH after horizontal trimming)
 * - Malformed thousands grouping (e.g. `"12,34"` in `en-US`/`th`, `"1,23,456.78"`, `"12 34"`)
 */
export function trySanitizeMoneyInput(
  raw: string,
  uiLocale: string,
): MoneySanitizeResult {
  if (raw.includes("\t") || raw.includes("\r") || raw.includes("\n")) {
    return { ok: false, raw, reason: "multi_cell" };
  }

  let text = trimHorizontalSpaces(raw);
  if (!text) {
    return { ok: true, value: "" };
  }
  if (text.length > MAX_MONEY_INPUT_LENGTH) {
    return { ok: false, raw, reason: "invalid_format" };
  }

  // Handle accounting negatives like "($1,000.00)"
  let accountingNegative = false;
  if (text.startsWith("(") && text.endsWith(")")) {
    accountingNegative = true;
    text = trimHorizontalSpaces(text.slice(1, -1));
    if (!text || text.includes("(") || text.includes(")")) {
      return { ok: false, raw, reason: "invalid_format" };
    }
  } else if (text.includes("(") || text.includes(")")) {
    return { ok: false, raw, reason: "invalid_format" };
  }

  // Normalize unicode minus signs (U+2212, en/em dash) and Thai numerals (๐-๙) to ASCII.
  text = normalizeThaiDigits(text.replace(/[\u2212\u2013\u2014]/g, "-"));

  // Extract optional leading sign before currency code/symbol.
  let explicitSign: "+" | "-" | null = null;
  if (text.startsWith("-") || text.startsWith("+")) {
    explicitSign = text[0] as "+" | "-";
    text = trimHorizontalSpaces(text.slice(1));
  }

  // Strip leading/trailing ISO currency codes separated by horizontal spaces (linear, no backtracking).
  const leadingCodeMatch = /^[A-Za-z]{2,5}(?=[ \u00A0\u202F])/.exec(text);
  if (leadingCodeMatch) {
    text = trimHorizontalSpaces(text.slice(leadingCodeMatch[0].length));
  }
  const trailingCodeMatch = /[A-Za-z]{2,5}$/.exec(text);
  if (
    trailingCodeMatch &&
    trailingCodeMatch.index > 0 &&
    isHorizontalSpaceCode(text.charCodeAt(trailingCodeMatch.index - 1))
  ) {
    text = trimHorizontalSpaces(text.slice(0, trailingCodeMatch.index));
  }

  // Strip unicode currency symbols ($, ฿, €, £, ¥, etc.) and trim edges.
  text = trimHorizontalSpaces(text.replace(/\p{Sc}/gu, ""));

  // Also allow sign immediately after currency symbol/code (e.g. "USD -1,000.00", "$-50").
  if (!explicitSign && (text.startsWith("-") || text.startsWith("+"))) {
    explicitSign = text[0] as "+" | "-";
    text = trimHorizontalSpaces(text.slice(1));
  }

  // Also allow bank/mainframe trailing sign (e.g. "1,234.56-", "$1,234.56-", "1,234.56- USD")
  // while rejecting ambiguous double signs such as "-1,234.56-" or "(1,234.56-)".
  if (text.endsWith("-") || text.endsWith("+")) {
    if (explicitSign !== null || accountingNegative) {
      return { ok: false, raw, reason: "invalid_format" };
    }
    explicitSign = text[text.length - 1] as "+" | "-";
    text = trimHorizontalSpaces(text.slice(0, -1));
  }

  if (accountingNegative && explicitSign !== null) {
    return { ok: false, raw, reason: "invalid_format" };
  }

  if (!text || /[^0-9,.'\u2019\u00A0\u202F _]/.test(text)) {
    return { ok: false, raw, reason: "invalid_format" };
  }

  const localeDecimal = detectLocaleDecimalSeparator(uiLocale);
  const hasComma = text.includes(",");
  const hasDot = text.includes(".");
  const hasSpaceGroup = /[ \u00A0\u202F_]/.test(text);
  const hasApostropheGroup = /['\u2019]/.test(text);

  let cleanCore: string;

  if (hasComma && hasDot) {
    if (hasSpaceGroup || hasApostropheGroup) {
      return { ok: false, raw, reason: "invalid_grouping" };
    }
    const lastComma = text.lastIndexOf(",");
    const lastDot = text.lastIndexOf(".");
    if (lastComma > lastDot) {
      // European style: 1.234,56 -> exactly one comma, strict 3-digit dot groups
      if (text.indexOf(",") !== lastComma) {
        return { ok: false, raw, reason: "invalid_grouping" };
      }
      const [intPart = "", fracPart = ""] = text.split(",");
      if (!STRICT_DOT_GROUPS.test(intPart) || !/^\d+$/.test(fracPart)) {
        return { ok: false, raw, reason: "invalid_grouping" };
      }
      cleanCore = `${intPart.replaceAll(".", "")}.${fracPart}`;
    } else {
      // Anglo / Thai style: 1,234.56 -> exactly one dot, strict 3-digit comma groups
      if (text.indexOf(".") !== lastDot) {
        return { ok: false, raw, reason: "invalid_grouping" };
      }
      const [intPart = "", fracPart = ""] = text.split(".");
      if (!STRICT_COMMA_GROUPS.test(intPart) || !/^\d+$/.test(fracPart)) {
        return { ok: false, raw, reason: "invalid_grouping" };
      }
      cleanCore = `${intPart.replaceAll(",", "")}.${fracPart}`;
    }
  } else if (hasComma) {
    const commaParts = text.split(",");
    if (localeDecimal === ",") {
      // In comma-decimal locales, comma is the decimal separator (only one allowed).
      if (commaParts.length !== 2) {
        return { ok: false, raw, reason: "invalid_grouping" };
      }
      const [intPart = "", fracPart = ""] = commaParts;
      const validInt =
        intPart === "" ||
        /^\d+$/.test(intPart) ||
        STRICT_SPACE_GROUPS.test(intPart) ||
        STRICT_APOSTROPHE_GROUPS.test(intPart);
      if (!validInt || !/^\d+$/.test(fracPart)) {
        return { ok: false, raw, reason: "invalid_grouping" };
      }
      const cleanInt = intPart === "" ? "0" : intPart.replace(/[ \u00A0\u202F_'\u2019]/g, "");
      cleanCore = `${cleanInt}.${fracPart}`;
    } else {
      // In dot-decimal locales (en, th, etc.), comma is strictly a 3-digit thousands separator.
      if (hasSpaceGroup || hasApostropheGroup || !STRICT_COMMA_GROUPS.test(text)) {
        return { ok: false, raw, reason: "invalid_grouping" };
      }
      cleanCore = text.replaceAll(",", "");
    }
  } else if (hasDot) {
    const dotParts = text.split(".");
    if (dotParts.length > 2) {
      if (
        localeDecimal === "," &&
        !hasSpaceGroup &&
        !hasApostropheGroup &&
        STRICT_DOT_GROUPS.test(text)
      ) {
        cleanCore = text.replaceAll(".", "");
      } else {
        return { ok: false, raw, reason: "invalid_grouping" };
      }
    } else {
      const [intPart = "", fracPart = ""] = dotParts;
      const validInt =
        intPart === "" ||
        /^\d+$/.test(intPart) ||
        STRICT_SPACE_GROUPS.test(intPart) ||
        STRICT_APOSTROPHE_GROUPS.test(intPart);
      if (!validInt || !/^\d+$/.test(fracPart)) {
        return { ok: false, raw, reason: "invalid_grouping" };
      }
      const cleanInt = intPart === "" ? "0" : intPart.replace(/[ \u00A0\u202F_'\u2019]/g, "");
      cleanCore = `${cleanInt}.${fracPart}`;
    }
  } else {
    if (/^\d+$/.test(text)) {
      cleanCore = text;
    } else if (STRICT_SPACE_GROUPS.test(text)) {
      cleanCore = text.replace(/[ \u00A0\u202F_]/g, "");
    } else if (STRICT_APOSTROPHE_GROUPS.test(text)) {
      cleanCore = text.replace(/['\u2019]/g, "");
    } else {
      return { ok: false, raw, reason: "invalid_grouping" };
    }
  }

  const isNegative = accountingNegative || explicitSign === "-";
  return { ok: true, value: isNegative ? `-${cleanCore}` : cleanCore };
}

/**
 * Formats an invalid pasted string for display in a single-line `<input type="text">`
 * so newlines/CRs are visibly preserved instead of silently stripped by the HTML
 * input value sanitization algorithm, while capping output length to prevent UI stalls.
 */
export function formatInvalidPasteForInput(
  raw: string,
  maxLength = MAX_INVALID_PASTE_DISPLAY_LENGTH,
): string {
  const overRawLimit = raw.length > maxLength;
  const slice = overRawLimit ? raw.slice(0, maxLength) : raw;
  const formatted = slice.replace(/\r\n|\r|\n/g, " ↵ ");
  if (overRawLimit || formatted.length > maxLength) {
    return `${formatted.slice(0, Math.max(0, maxLength - 1))}…`;
  }
  return formatted;
}

/**
 * Sanitizes pasted or typed money input by stripping currency symbols, currency codes,
 * whitespace, and valid locale thousands separators before calling `parse_money_input` in Rust.
 *
 * Invalid inputs (multi-cell pastes containing `\t`/`\r`/`\n` or malformed thousands
 * grouping such as `"12,34"` in `en-US`) are returned UNMODIFIED so callers and Rust
 * reject them rather than silently corrupting the number.
 */
export function sanitizeMoneyInputForParse(raw: string, uiLocale: string): string {
  const result = trySanitizeMoneyInput(raw, uiLocale);
  return result.ok ? result.value : raw;
}

const MAX_BALANCE_EXPRESSION_TERMS = 16;
const MAX_BALANCE_EXPRESSION_LENGTH = 512;

export type BalanceExpressionResult =
  | { ok: true; minor: bigint; isExpression: boolean }
  | { ok: false; error: "empty" | "invalid" | "overflow"; multiCell?: boolean };

/**
 * Formats an exact BigInt minor-unit balance as an editable ASCII decimal string.
 */
export function formatMinorUnitsInput(minor: bigint, scale: number): string {
  return minorUnitsToEditableString(minor.toString(), scale);
}

/**
 * Parses a single balance value or a simple bounded exact-BigInt addition/subtraction
 * expression (up to 16 terms separated by binary `+` or `-`).
 *
 * Strictly forbids `*`, `/`, parentheses around expressions, `eval`, or JS floats.
 * Enforces signed 64-bit integer bounds `[-2^63, 2^63 - 1]`.
 */
export function parseBalanceExpressionToMinor(
  raw: string,
  scale: number,
  uiLocale = "en-US",
): BalanceExpressionResult {
  if (raw.includes("\t") || raw.includes("\r") || raw.includes("\n")) {
    return { ok: false, error: "invalid", multiCell: true };
  }
  const trimmed = trimHorizontalSpaces(raw);
  if (!trimmed) {
    return { ok: false, error: "empty" };
  }
  if (!Number.isInteger(scale) || scale < 0 || scale > MAX_CURRENCY_SCALE) {
    return { ok: false, error: "invalid" };
  }
  if (trimmed.length > MAX_BALANCE_EXPRESSION_LENGTH) {
    return { ok: false, error: "invalid" };
  }

  // Normalize unicode minus signs (U+2212, en/em dash) and Thai numerals before scanning.
  const normalized = normalizeThaiDigits(trimmed.replace(/[\u2212\u2013\u2014]/g, "-"));

  // Reject trailing binary operators (e.g. "100 +", "100 -", "100+").
  const lastChar = normalized[normalized.length - 1];
  if (lastChar === "+" || lastChar === "-") {
    return { ok: false, error: "invalid" };
  }

  // Fast path: no '+' or '-' anywhere -> single balance value (supports accounting negatives like "(45.00)").
  if (!normalized.includes("+") && !normalized.includes("-")) {
    const sanitized = trySanitizeMoneyInput(trimmed, uiLocale);
    if (!sanitized.ok) {
      return { ok: false, error: "invalid" };
    }
    const parsed = parseSanitizedDecimalToMinor(sanitized.value, scale);
    if (!parsed.ok) {
      return { ok: false, error: parsed.error === "overflow" ? "overflow" : "invalid" };
    }
    return { ok: true, minor: BigInt(parsed.minorUnits), isExpression: false };
  }

  // Tokenize into signed terms separated by binary '+' or '-'.
  const terms: Array<{ sign: 1n | -1n; raw: string }> = [];
  let currentSign: 1n | -1n = 1n;
  let termStart = 0;
  let seenDigit = false;
  let seenLeadingUnarySign = false;

  for (let i = 0; i < normalized.length; i += 1) {
    const ch = normalized[i]!;
    if (ch >= "0" && ch <= "9") {
      seenDigit = true;
      continue;
    }
    if (ch === "+" || ch === "-") {
      if (!seenDigit) {
        // Unary sign is only permitted once on the very first term (e.g. "-100 + 25.50", "$-50 + 10").
        if (terms.length === 0 && !seenLeadingUnarySign) {
          seenLeadingUnarySign = true;
          continue;
        }
        return { ok: false, error: "invalid" };
      }
      const slice = trimHorizontalSpaces(normalized.slice(termStart, i));
      if (!slice) {
        return { ok: false, error: "invalid" };
      }
      terms.push({ sign: currentSign, raw: slice });
      if (terms.length >= MAX_BALANCE_EXPRESSION_TERMS) {
        return { ok: false, error: "invalid" };
      }
      currentSign = ch === "-" ? -1n : 1n;
      termStart = i + 1;
      seenDigit = false;
    }
  }

  if (!seenDigit) {
    return { ok: false, error: "invalid" };
  }
  const finalSlice = trimHorizontalSpaces(normalized.slice(termStart));
  if (!finalSlice) {
    return { ok: false, error: "invalid" };
  }
  terms.push({ sign: currentSign, raw: finalSlice });

  if (terms.length > MAX_BALANCE_EXPRESSION_TERMS) {
    return { ok: false, error: "invalid" };
  }

  const isExpression = terms.length > 1;
  let total = 0n;

  for (const term of terms) {
    // Disallow parentheses inside multi-term expressions (no grouping syntax).
    if (isExpression && (term.raw.includes("(") || term.raw.includes(")"))) {
      return { ok: false, error: "invalid" };
    }
    const sanitized = trySanitizeMoneyInput(term.raw, uiLocale);
    if (!sanitized.ok) {
      return { ok: false, error: "invalid" };
    }
    const parsed = parseSanitizedDecimalToMinor(sanitized.value, scale);
    if (!parsed.ok) {
      return { ok: false, error: parsed.error === "overflow" ? "overflow" : "invalid" };
    }
    const termMinor = BigInt(parsed.minorUnits);
    total += term.sign * termMinor;
  }

  if (total < I64_MIN || total > I64_MAX) {
    return { ok: false, error: "overflow" };
  }

  return { ok: true, minor: total, isExpression };
}

/**
 * Formats an exact civil date (`YYYY-MM-DD`) in UTC so local device time zones
 * never shift the calendar date (`SPEC.md` section 5, ADR 0001).
 */
export function formatCivilDate(
  isoDate: string | null | undefined,
  locale: string,
  emptyFallback = "-",
  dateFormat: DateDisplayFormat = "locale",
): string {
  if (!isoDate) {
    return emptyFallback;
  }
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate.trim());
  if (!match) {
    return isoDate;
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const utcDate = new Date(Date.UTC(year, month - 1, day));
  if (
    utcDate.getUTCFullYear() !== year ||
    utcDate.getUTCMonth() !== month - 1 ||
    utcDate.getUTCDate() !== day
  ) {
    return isoDate;
  }
  if (dateFormat === "iso") {
    return `${match[1]}-${match[2]}-${match[3]}`;
  }
  if (dateFormat === "us") {
    return `${match[2]}/${match[3]}/${match[1]}`;
  }
  if (dateFormat === "eu") {
    return `${match[3]}/${match[2]}/${match[1]}`;
  }
  try {
    let formatter = dateFormatCache.get(locale);
    if (!formatter) {
      formatter = new Intl.DateTimeFormat(locale, {
        dateStyle: "medium",
        timeZone: "UTC",
      });
      dateFormatCache.set(locale, formatter);
    }
    return formatter.format(utcDate);
  } catch {
    return isoDate;
  }
}

/**
 * Returns the local calendar date (`YYYY-MM-DD`) for `now` (defaulting to current device clock),
 * avoiding UTC day-shift off-by-one fallbacks in non-UTC time zones.
 */
export function localTodayIsoDate(now: Date = new Date()): string {
  const year = String(now.getFullYear()).padStart(4, "0");
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

/**
 * Returns the local calendar `{ year, month }` (1..=12) for `now` (defaulting to current device clock).
 */
export function localYearMonth(now: Date = new Date()): { year: number; month: number } {
  return {
    year: now.getFullYear(),
    month: now.getMonth() + 1,
  };
}

const MS_PER_UTC_DAY = 86_400_000;

function parseCivilDateUtcMs(isoDate: string): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate.trim());
  if (!match) {
    return null;
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const ms = Date.UTC(year, month - 1, day);
  const utcDate = new Date(ms);
  if (
    utcDate.getUTCFullYear() !== year ||
    utcDate.getUTCMonth() !== month - 1 ||
    utcDate.getUTCDate() !== day
  ) {
    return null;
  }
  return ms;
}

/**
 * Returns the exact number of whole civil calendar days from `fromIso` to `toIso`
 * (`toIso - fromIso`) using strictly `Date.UTC(year, month - 1, day)` so device
 * time zones and DST transitions never shift calendar dates.
 * Returns `null` if either input is not a valid `YYYY-MM-DD` civil date.
 */
export function civilDaysBetween(fromIso: string, toIso: string): number | null {
  const fromMs = parseCivilDateUtcMs(fromIso);
  const toMs = parseCivilDateUtcMs(toIso);
  if (fromMs === null || toMs === null) {
    return null;
  }
  return Math.round((toMs - fromMs) / MS_PER_UTC_DAY);
}

function daysInUtcMonth(year: number, month1Based: number): number {
  return new Date(Date.UTC(year, month1Based, 0)).getUTCDate();
}

export type DueCountdownTone = "urgent" | "soon" | "normal";

/**
 * Computes the exact number of UTC civil days from `todayIso` (`YYYY-MM-DD`) until the
 * next monthly due day `dueDay` (`1..=31`), clamping month-end days (e.g. 31 in Feb -> 28/29)
 * and rolling Dec -> Jan when the current month's due day has already passed.
 * Returns `0` when due today, or `null` for invalid `dueDay` or `todayIso`.
 */
export function daysUntilMonthlyDueDay(
  dueDay: number | null | undefined,
  todayIso: string | null | undefined,
): number | null {
  if (
    typeof dueDay !== "number" ||
    !Number.isInteger(dueDay) ||
    dueDay < 1 ||
    dueDay > 31
  ) {
    return null;
  }
  if (!todayIso) {
    return null;
  }
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(todayIso.trim());
  if (!match) {
    return null;
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const todayMs = Date.UTC(year, month - 1, day);
  const utcToday = new Date(todayMs);
  if (
    utcToday.getUTCFullYear() !== year ||
    utcToday.getUTCMonth() !== month - 1 ||
    utcToday.getUTCDate() !== day
  ) {
    return null;
  }

  const clampedCurrent = Math.min(dueDay, daysInUtcMonth(year, month));
  if (clampedCurrent >= day) {
    return clampedCurrent - day;
  }

  const nextYear = month === 12 ? year + 1 : year;
  const nextMonth = month === 12 ? 1 : month + 1;
  const clampedNext = Math.min(dueDay, daysInUtcMonth(nextYear, nextMonth));
  const nextDueMs = Date.UTC(nextYear, nextMonth - 1, clampedNext);
  return Math.round((nextDueMs - todayMs) / MS_PER_UTC_DAY);
}

/**
 * Classifies a credit card due-day countdown into a semantic tone:
 * - `0` -> `"urgent"` (Due today)
 * - `1..=5` -> `"soon"` (Due tomorrow / Due in 2d..5d)
 * - `> 5` -> `"normal"` (Due in Xd)
 */
export function classifyDueCountdownTone(daysUntilDue: number): DueCountdownTone {
  if (daysUntilDue <= 0) {
    return "urgent";
  }
  if (daysUntilDue <= 5) {
    return "soon";
  }
  return "normal";
}

export type RelativeAgeDescriptor =
  | { kind: "never" }
  | { kind: "today" }
  | { kind: "yesterday" }
  | { kind: "days"; count: number }
  | { kind: "months"; count: number }
  | { kind: "years"; count: number }
  | { kind: "future"; count: number };

export function describeRelativeAge(
  checkedIso: string | null | undefined,
  todayIso: string | null | undefined,
): RelativeAgeDescriptor | null {
  if (!checkedIso || !checkedIso.trim()) {
    return { kind: "never" };
  }
  if (!todayIso || !todayIso.trim()) {
    return null;
  }
  const diff = civilDaysBetween(checkedIso, todayIso);
  if (diff === null) {
    return null;
  }
  if (diff === 0) {
    return { kind: "today" };
  }
  if (diff === 1) {
    return { kind: "yesterday" };
  }
  if (diff < 0) {
    return { kind: "future", count: -diff };
  }
  if (diff < 60) {
    return { kind: "days", count: diff };
  }
  if (diff < 365) {
    return { kind: "months", count: Math.min(11, Math.floor(diff / 30)) };
  }
  return { kind: "years", count: Math.floor(diff / 365) };
}

export type RelativeAgeTranslator = <
  K extends
    | "age-today"
    | "age-yesterday"
    | "age-days-ago"
    | "age-months-ago"
    | "age-years-ago"
    | "age-in-days"
    | "sheet-never",
>(
  id: K,
  ...args: MessageArgs<K> extends undefined ? [] : [MessageArgs<K>]
) => string;

/**
 * Formats a checked civil date relative to `todayIso` using localized Fluent keys.
 * Returns `null` when `todayIso` is absent or either date is invalid.
 */
export function formatRelativeAge(
  checkedIso: string | null | undefined,
  todayIso: string | null | undefined,
  t: RelativeAgeTranslator,
): string | null {
  const desc = describeRelativeAge(checkedIso, todayIso);
  if (!desc) {
    return null;
  }
  switch (desc.kind) {
    case "never":
      return t("sheet-never");
    case "today":
      return t("age-today");
    case "yesterday":
      return t("age-yesterday");
    case "days":
      return t("age-days-ago", { count: desc.count });
    case "months":
      return t("age-months-ago", { count: desc.count });
    case "years":
      return t("age-years-ago", { count: desc.count });
    case "future":
      return t("age-in-days", { count: desc.count });
  }
}

function isNegativeZeroPercentRatio(trimmed: string): boolean {
  if (!trimmed.startsWith("-")) {
    return false;
  }
  const unsigned = trimmed.slice(1);
  const dotIdx = unsigned.indexOf(".");
  const intPart = dotIdx === -1 ? unsigned : unsigned.slice(0, dotIdx);
  const fracPart = dotIdx === -1 ? "" : unsigned.slice(dotIdx + 1);
  if (!/^0*$/.test(intPart)) {
    return false;
  }
  // 1 decimal place of percent = 3 decimal places of ratio.
  // Under half-away-from-zero rounding, magnitude < 0.0005 rounds to 0.0%.
  const padded = fracPart.padEnd(4, "0");
  if (padded.slice(0, 3) !== "000") {
    return false;
  }
  const fourthDigit = padded.charCodeAt(3) - 0x30;
  return fourthDigit < 5;
}

/**
 * Formats credit utilization (0..1+ as an exact decimal ratio string or finite number)
 * as a localized percentage string without showing anything when absent.
 * Uses ES2023 `Intl.NumberFormat.format(StringNumericLiteral)` when given a BigInt-derived
 * decimal string so precision is never lost through IEEE-754 float narrowing.
 */
export function formatUtilization(
  utilization: number | string | null | undefined,
  locale: string,
  emptyFallback = "-",
): string {
  if (utilization === null || utilization === undefined) {
    return emptyFallback;
  }
  let formatter = percentFormatCache.get(locale);
  if (!formatter) {
    formatter = new Intl.NumberFormat(locale, {
      style: "percent",
      minimumFractionDigits: 1,
      maximumFractionDigits: 1,
    });
    percentFormatCache.set(locale, formatter);
  }
  if (typeof utilization === "string") {
    const trimmed = utilization.trim();
    if (!isStringNumericLiteral(trimmed)) {
      return emptyFallback;
    }
    if (isNegativeZeroPercentRatio(trimmed)) {
      return formatter.format(0);
    }
    return formatter.format(trimmed);
  }
  if (!Number.isFinite(utilization)) {
    return emptyFallback;
  }
  const normalized =
    Object.is(utilization, -0) || (utilization < 0 && utilization > -0.0005) ? 0 : utilization;
  return formatter.format(normalized);
}

/**
 * Computes exact utilization ratio as a decimal string scaled to `fractionDigits`
 * decimal places (default 4 = basis points, rounded half-away-from-zero in BigInt)
 * without EVER narrowing through JS `number`. Returns null when credit limit is absent or <= 0.
 *
 * Example: balance "5000", limit "10000" -> "0.5000" (formats as "50.0%").
 * Pass `fractionDigits = 3` when feeding directly into 1-decimal percentage display
 * to avoid double-rounding (e.g. 4949/100000 -> "0.049" -> "4.9%", not "5.0%").
 */
export function computeUtilizationDecimalString(
  balanceMinor: MinorUnitsString | null | undefined,
  creditLimitMinor: MinorUnitsString | null | undefined,
  fractionDigits = 4,
): string | null {
  if (!balanceMinor || !creditLimitMinor) {
    return null;
  }
  if (
    !Number.isInteger(fractionDigits) ||
    fractionDigits < 0 ||
    fractionDigits > MAX_CURRENCY_SCALE
  ) {
    return null;
  }
  const balance = parseStrictBigInt(balanceMinor);
  const limit = parseStrictBigInt(creditLimitMinor);
  if (balance === null || limit === null || limit <= 0n) {
    return null;
  }
  const negative = balance < 0n;
  const absBalance = negative ? -balance : balance;
  const scaleFactor = 10n ** BigInt(fractionDigits);
  // Exact half-away-from-zero rounding to `fractionDigits` decimal places in BigInt.
  const scaled = (absBalance * scaleFactor * 2n + limit) / (limit * 2n);
  const signedScaled = negative && scaled > 0n ? -scaled : scaled;
  return minorUnitsToDecimalString(signedScaled.toString(), fractionDigits);
}

/**
 * Formats an exact BigInt utilization ratio directly as a localized 1-decimal
 * percentage string using single-step BigInt rounding (fractionDigits = 3)
 * without double-rounding or narrowing through JS `number`.
 */
export function formatUtilizationFromMinorUnits(
  balanceMinor: MinorUnitsString | null | undefined,
  creditLimitMinor: MinorUnitsString | null | undefined,
  locale: string,
  emptyFallback = "-",
): string {
  const ratioStr = computeUtilizationDecimalString(balanceMinor, creditLimitMinor, 3);
  return formatUtilization(ratioStr, locale, emptyFallback);
}

/**
 * Computes exact utilization ratio from BigInt minor units, returning an exact
 * basis-points decimal string (never narrowed through JS `number`).
 */
export function computeUtilizationRatio(
  balanceMinor: MinorUnitsString | null | undefined,
  creditLimitMinor: MinorUnitsString | null | undefined,
): string | null {
  return computeUtilizationDecimalString(balanceMinor, creditLimitMinor);
}

function gcdBigInt(a: bigint, b: bigint): bigint {
  let x = a < 0n ? -a : a;
  let y = b < 0n ? -b : b;
  while (y !== 0n) {
    const r = x % y;
    x = y;
    y = r;
  }
  return x === 0n ? 1n : x;
}

/**
 * Parses a positive decimal quote rate string (e.g. "0.03", ".03", "60,000", "1.25")
 * into reduced positive integer strings `{ numerator, denominator }` using BigInt only.
 * Enforces bounded length (avoiding huge BigInt exponentiation stalls) and strict
 * 3-digit comma grouping so malformed strings like "1,23" are rejected instead of
 * silently turning into "123".
 */
export function decimalRateToRationalStrings(
  raw: string,
): { numerator: string; denominator: string } | null {
  const trimmed = normalizeThaiDigits(raw.trim());
  if (!trimmed || trimmed.length > MAX_RATE_INPUT_LENGTH) {
    return null;
  }
  const dotIdx = trimmed.indexOf(".");
  let rawInt: string;
  let fracPart: string;
  if (dotIdx === -1) {
    rawInt = trimmed;
    fracPart = "";
  } else {
    if (trimmed.indexOf(".", dotIdx + 1) !== -1) {
      return null;
    }
    rawInt = trimmed.slice(0, dotIdx);
    fracPart = trimmed.slice(dotIdx + 1);
    if (!/^\d+$/.test(fracPart)) {
      return null;
    }
  }

  let intPart: string;
  if (rawInt === "") {
    if (fracPart === "") {
      return null;
    }
    intPart = "0";
  } else if (/^\d+$/.test(rawInt)) {
    intPart = rawInt;
  } else if (STRICT_COMMA_GROUPS.test(rawInt)) {
    intPart = rawInt.replaceAll(",", "");
  } else {
    return null;
  }

  const den = 10n ** BigInt(fracPart.length);
  const num = BigInt(intPart) * den + BigInt(fracPart || "0");
  if (num <= 0n || den <= 0n) {
    return null;
  }
  const g = gcdBigInt(num, den);
  const reducedNum = num / g;
  const reducedDen = den / g;
  if (reducedNum > I64_MAX || reducedDen > I64_MAX) {
    return null;
  }
  return {
    numerator: reducedNum.toString(),
    denominator: reducedDen.toString(),
  };
}

/**
 * Formats an exact integer ratio (`numerator / denominator`) without binary floats.
 * If the reduced denominator has only factors of 2 and 5, formats as exact decimal;
 * otherwise renders `numerator / denominator`.
 */
export function formatRationalRate(numerator: string, denominator: string): string {
  const num = parseStrictBigInt(numerator);
  const den = parseStrictBigInt(denominator);
  if (num === null || den === null || den <= 0n) {
    return `${numerator}/${denominator}`;
  }
  const g = gcdBigInt(num, den);
  const rNum = num / g;
  const rDen = den / g;
  if (rDen === 1n) {
    return rNum.toString();
  }
  let tmp = rDen;
  let twos = 0;
  let fives = 0;
  while (tmp % 2n === 0n) {
    tmp /= 2n;
    twos += 1;
  }
  while (tmp % 5n === 0n) {
    tmp /= 5n;
    fives += 1;
  }
  if (tmp !== 1n) {
    return `${rNum.toString()}/${rDen.toString()}`;
  }
  const scale = Math.max(twos, fives);
  const mult = (2n ** BigInt(scale - twos)) * (5n ** BigInt(scale - fives));
  const negative = rNum < 0n;
  const absNum = negative ? -rNum : rNum;
  const scaled = (absNum * mult).toString().padStart(scale + 1, "0");
  const whole = scaled.slice(0, scaled.length - scale);
  const frac = scaled.slice(scaled.length - scale).replace(/0+$/, "");
  const prefix = negative && absNum !== 0n ? "-" : "";
  return frac ? `${prefix}${whole}.${frac}` : `${prefix}${whole}`;
}

/**
 * Curated fallback list of common IANA time zones (always includes UTC).
 */
export const CURATED_TIME_ZONES: readonly string[] = [
  "UTC",
  "America/New_York",
  "America/Chicago",
  "America/Denver",
  "America/Los_Angeles",
  "America/Phoenix",
  "America/Anchorage",
  "Pacific/Honolulu",
  "America/Toronto",
  "America/Vancouver",
  "Europe/London",
  "Europe/Dublin",
  "Europe/Paris",
  "Europe/Berlin",
  "Europe/Zurich",
  "Asia/Bangkok",
  "Asia/Singapore",
  "Asia/Hong_Kong",
  "Asia/Tokyo",
  "Asia/Seoul",
  "Asia/Kolkata",
  "Australia/Sydney",
  "Pacific/Auckland",
];

/**
 * Builds a deduplicated list of IANA time zone identifiers combining:
 * 1. Any caller-supplied extra zones (e.g. detected device zone, stored book zone, draft zone,
 *    including IANA aliases that ICU might omit from `Intl.supportedValuesOf`),
 * 2. Curated common zones (including `"UTC"`),
 * 3. Runtime-enumerated zones from `Intl.supportedValuesOf("timeZone")` when supported.
 */
export function buildTimeZoneOptions(
  extraZones: readonly (string | null | undefined)[] = [],
): string[] {
  const seen = new Set<string>();
  const out: string[] = [];

  const add = (raw: string | null | undefined) => {
    if (typeof raw !== "string") {
      return;
    }
    const trimmed = raw.trim();
    if (!trimmed || seen.has(trimmed)) {
      return;
    }
    seen.add(trimmed);
    out.push(trimmed);
  };

  for (const extra of extraZones) {
    add(extra);
  }
  for (const curated of CURATED_TIME_ZONES) {
    add(curated);
  }

  try {
    const intlAny = Intl as typeof Intl & {
      supportedValuesOf?: (key: string) => string[];
    };
    if (typeof intlAny.supportedValuesOf === "function") {
      const supported = intlAny.supportedValuesOf("timeZone");
      if (Array.isArray(supported)) {
        for (const tz of supported) {
          add(tz);
        }
      }
    }
  } catch {
    // Keep curated + extra fallback list when runtime enumeration is unavailable.
  }

  add("UTC");
  return out;
}
