import type { useI18n } from "@/i18n/I18nProvider";
import {
  normalizeThaiDigits,
  parseSanitizedDecimalToMinor,
  trySanitizeMoneyInput,
} from "@/i18n/format";
import type { StaticMessageId } from "@/i18n/keys";
import { IpcClientError } from "@/ipc/client";
import type { CadenceCode } from "@/ipc/types";

const I64_MIN = -9223372036854775808n;
const I64_MAX = 9223372036854775807n;
const STRICT_POINTS_COMMA_GROUPS = /^\d{1,3}(?:,\d{3})+$/;
const STRICT_POINTS_SPACE_GROUPS = /^\d{1,3}(?:[ \u00A0\u202F_]\d{3})+$/;

export function isHttpUrl(value: string): boolean {
  if (!/^https?:\/\/[^/?#]/i.test(value) || /[\s\p{Cc}<>\\]/u.test(value)) return false;
  try {
    return Boolean(new URL(value).hostname);
  } catch {
    return false;
  }
}

export const STANDARD_CADENCES: readonly {
  readonly code: CadenceCode;
  readonly labelKey: StaticMessageId;
}[] = [
  { code: "weekly", labelKey: "cadence-weekly" },
  { code: "biweekly", labelKey: "cadence-biweekly" },
  { code: "semimonthly", labelKey: "cadence-semimonthly" },
  { code: "monthly", labelKey: "cadence-monthly" },
  { code: "quarterly", labelKey: "cadence-quarterly" },
  { code: "annual", labelKey: "cadence-annual" },
];

/**
 * Formats integer basis points (e.g. `525` -> `"5.25%"`, `-50` -> `"-0.5%"`)
 * using pure integer division/modulo without floating-point rounding.
 */
export function formatBpsPercent(bps: number | null | undefined): string {
  const editable = bpsToEditablePercent(bps);
  return editable ? `${editable}%` : "";
}

/**
 * Formats integer basis points into an editable decimal percent string without `%`.
 */
export function bpsToEditablePercent(bps: number | null | undefined): string {
  if (bps === null || bps === undefined || !Number.isFinite(bps)) {
    return "";
  }
  const rounded = Math.round(bps);
  if (rounded === 0) {
    return "0";
  }
  const sign = rounded < 0 ? "-" : "";
  const abs = Math.abs(rounded);
  const whole = Math.trunc(abs / 100);
  const rem = abs % 100;
  if (rem === 0) {
    return `${sign}${whole}`;
  }
  const frac = String(rem).padStart(2, "0").replace(/0+$/, "");
  return `${sign}${whole}.${frac}`;
}

/**
 * Parses a decimal percentage string into integer basis points (`0..=maxBps`).
 * Accepts optional trailing `%`, leading-dot decimals (`.5`), and Thai digits.
 * Returns `null` for blank strings and `NaN` for invalid or out-of-range inputs.
 */
export function parsePercentToBps(raw: string, maxBps = 10000): number | null {
  let trimmed = normalizeThaiDigits(raw.trim());
  if (!trimmed) {
    return null;
  }
  if (trimmed.endsWith("%")) {
    trimmed = trimmed.slice(0, -1).trim();
    if (!trimmed) {
      return NaN;
    }
  }
  const match = /^(?:(\d+)(?:\.(\d{1,2}))?|\.(\d{1,2}))$/.exec(trimmed);
  if (!match) {
    return NaN;
  }
  const wholeStr = match[1] ?? "0";
  const fracStr = match[2] ?? match[3] ?? "";
  if (wholeStr.length > 9) {
    return NaN;
  }
  const whole = Number(wholeStr);
  const frac = Number(fracStr.padEnd(2, "0"));
  const bps = whole * 100 + frac;
  if (!Number.isSafeInteger(bps) || bps < 0 || bps > maxBps) {
    return NaN;
  }
  return bps;
}

/**
 * Formats integer education credits (`10_000 = 1.0` credit, e.g. `5000` -> `"0.5"`, `10000` -> `"1"`)
 * using pure integer division/modulo without floating-point rounding.
 */
export function creditsBpsToEditable(bps: number | null | undefined): string {
  if (bps === null || bps === undefined || !Number.isFinite(bps)) {
    return "";
  }
  const rounded = Math.round(bps);
  if (rounded === 0) {
    return "0";
  }
  const sign = rounded < 0 ? "-" : "";
  const abs = Math.abs(rounded);
  const whole = Math.trunc(abs / 10000);
  const rem = abs % 10000;
  if (rem === 0) {
    return `${sign}${whole}`;
  }
  const frac = String(rem).padStart(4, "0").replace(/0+$/, "");
  return `${sign}${whole}.${frac}`;
}

/**
 * Parses a decimal credit value into integer credit basis points (`10_000 = 1.0` credit, `0..=maxBps`).
 * Accepts up to 4 decimal places, leading-dot decimals (`.5`), and Thai digits.
 * Returns `null` for blank strings and `NaN` for invalid or out-of-range inputs.
 */
export function parseCreditsToBps(raw: string, maxBps = 100_000_000): number | null {
  const trimmed = normalizeThaiDigits(raw.trim());
  if (!trimmed) {
    return null;
  }
  const match = /^(?:(\d+)(?:\.(\d{1,4}))?|\.(\d{1,4}))$/.exec(trimmed);
  if (!match) {
    return NaN;
  }
  const wholeStr = match[1] ?? "0";
  const fracStr = match[2] ?? match[3] ?? "";
  if (wholeStr.length > 9) {
    return NaN;
  }
  const whole = Number(wholeStr);
  const frac = Number(fracStr.padEnd(4, "0"));
  const bps = whole * 10000 + frac;
  if (!Number.isSafeInteger(bps) || bps < 0 || bps > maxBps) {
    return NaN;
  }
  return bps;
}

/**
 * Strictly parses an optional base-10 integer string within `[min, max]`.
 * Returns `null` when blank, the parsed integer when valid, or `"INVALID"` when malformed or out of range.
 */
export function parseOptionalInt(
  raw: string,
  min: number,
  max: number,
): number | null | "INVALID" {
  const trimmed = normalizeThaiDigits(raw.trim());
  if (!trimmed) {
    return null;
  }
  if (!/^[+-]?\d+$/.test(trimmed)) {
    return "INVALID";
  }
  const num = Number(trimmed);
  if (!Number.isSafeInteger(num) || num < min || num > max) {
    return "INVALID";
  }
  return num === 0 ? 0 : num;
}

/**
 * Strictly parses a loyalty points integer string into canonical signed 64-bit integer string.
 * Rejects multi-cell pastes (`\t`, `\r`, `\n`), decimals, malformed grouping (e.g. `"1,23"`),
 * and out-of-range i64 integers. Returns `null` when blank or `"INVALID"` when malformed.
 */
export function parseStrictPointsInteger(
  raw: string,
  options?: { allowNegative?: boolean },
): string | null | "INVALID" {
  if (raw.includes("\t") || raw.includes("\r") || raw.includes("\n")) {
    return "INVALID";
  }
  const trimmed = normalizeThaiDigits(raw.trim().replace(/\u2212/g, "-"));
  if (!trimmed) {
    return null;
  }
  let negative = false;
  let core = trimmed;
  if (core.startsWith("-") || core.startsWith("+")) {
    negative = core.startsWith("-");
    core = core.slice(1).trim();
  }
  if (!core) {
    return "INVALID";
  }
  if (negative && options?.allowNegative === false) {
    return "INVALID";
  }
  let cleanDigits: string;
  if (/^\d+$/.test(core)) {
    cleanDigits = core;
  } else if (STRICT_POINTS_COMMA_GROUPS.test(core)) {
    cleanDigits = core.replaceAll(",", "");
  } else if (STRICT_POINTS_SPACE_GROUPS.test(core)) {
    cleanDigits = core.replace(/[ \u00A0\u202F_]/g, "");
  } else {
    return "INVALID";
  }
  const mag = BigInt(cleanDigits);
  const signed = negative && mag > 0n ? -mag : mag;
  if (signed < I64_MIN || signed > I64_MAX) {
    return "INVALID";
  }
  return signed.toString();
}

/**
 * Parses an optional user money string into exact minor-unit decimal string.
 * Returns `null` when blank; throws `IpcClientError("invalid_money")` when malformed.
 */
export function parseOptionalMoneyMinor(
  raw: string,
  scale: number,
  locale: string,
): string | null {
  if (!raw.trim()) {
    return null;
  }
  return parseRequiredMoneyMinor(raw, scale, locale);
}

/**
 * Parses a required user money string into exact minor-unit decimal string.
 * Throws `IpcClientError("invalid_money")` when blank or malformed.
 */
export function parseRequiredMoneyMinor(
  raw: string,
  scale: number,
  locale: string,
): string {
  const sanitized = trySanitizeMoneyInput(raw, locale);
  if (!sanitized.ok || !sanitized.value) {
    throw new IpcClientError("invalid_money");
  }
  const parsed = parseSanitizedDecimalToMinor(sanitized.value, scale);
  if (!parsed.ok) {
    throw new IpcClientError("invalid_money");
  }
  return parsed.minorUnits;
}

/**
 * Formats byte lengths into localized B / KB / MB labels using rounded integer arithmetic.
 */
export function formatByteSize(
  byteLen: number,
  t: ReturnType<typeof useI18n>["t"],
  numFmt: Intl.NumberFormat,
): string {
  const safeBytes = !Number.isFinite(byteLen) || byteLen <= 0 ? 0 : Math.round(byteLen);
  if (safeBytes < 1024) {
    return t("att-size-bytes", { value: numFmt.format(safeBytes) });
  }
  const kbTenths = Math.round((safeBytes * 10) / 1024);
  if (kbTenths < 10240) {
    const whole = Math.floor(kbTenths / 10);
    const tenths = kbTenths % 10;
    return t("att-size-kb", { value: tenths > 0 ? `${whole}.${tenths}` : `${whole}` });
  }
  const mbTenths = Math.round((safeBytes / (1024 * 1024)) * 10);
  const whole = Math.floor(mbTenths / 10);
  const tenths = mbTenths % 10;
  return t("att-size-mb", { value: tenths > 0 ? `${whole}.${tenths}` : `${whole}` });
}

export function ownerAccentColor(
  isJoint: boolean,
  primaryOwnerColor?: string | null,
): string {
  return isJoint ? "var(--color-joint-accent)" : primaryOwnerColor || "var(--accent)";
}

/** Returns true when a balance minor-unit string is strictly equal to 0 (null/unknown is NOT zero). */
export function isZeroMinorBalance(balanceMinor: string | null | undefined): boolean {
  if (balanceMinor == null) {
    return false;
  }
  const trimmed = balanceMinor.trim();
  if (!trimmed || !/^[+-]?\d+$/.test(trimmed)) {
    return false;
  }
  return BigInt(trimmed) === 0n;
}

/** Prompts for confirmation when `confirmBeforeDelete` is enabled; skips unimplemented jsdom stub. */
export function confirmDeleteAction(
  confirmBeforeDelete: boolean | undefined,
  message: string,
): boolean {
  if (!confirmBeforeDelete) {
    return true;
  }
  if (typeof window === "undefined" || typeof window.confirm !== "function") {
    return true;
  }
  if (
    typeof navigator !== "undefined" &&
    /\bjsdom\b/i.test(navigator.userAgent) &&
    window.confirm.toString().includes("notImplemented")
  ) {
    return true;
  }
  try {
    const result = window.confirm(message);
    return result !== false;
  } catch {
    return true;
  }
}
