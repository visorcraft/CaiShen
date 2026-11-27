import type { useI18n } from "@/i18n/I18nProvider";
import { parseSanitizedDecimalToMinor, trySanitizeMoneyInput } from "@/i18n/format";
import type { StaticMessageId } from "@/i18n/keys";
import { IpcClientError } from "@/ipc/client";
import type { CadenceCode } from "@/ipc/types";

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
  if (bps === null || bps === undefined) {
    return "";
  }
  const sign = bps < 0 ? "-" : "";
  const abs = Math.abs(bps);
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
 * Returns `null` for blank strings and `NaN` for invalid inputs.
 */
export function parsePercentToBps(raw: string, maxBps = 10000): number | null {
  const trimmed = raw.trim();
  if (!trimmed) {
    return null;
  }
  const match = /^(\d{1,4})(?:\.(\d{1,2}))?$/.exec(trimmed);
  if (!match) {
    return NaN;
  }
  const whole = Number(match[1]);
  const frac = Number((match[2] ?? "").padEnd(2, "0"));
  const bps = whole * 100 + frac;
  if (bps < 0 || bps > maxBps) {
    return NaN;
  }
  return bps;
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
 * Formats byte lengths into localized B / KB / MB labels using integer arithmetic.
 */
export function formatByteSize(
  byteLen: number,
  t: ReturnType<typeof useI18n>["t"],
  numFmt: Intl.NumberFormat,
): string {
  if (byteLen >= 1024 * 1024) {
    const whole = Math.floor(byteLen / (1024 * 1024));
    const tenths = Math.floor(((byteLen % (1024 * 1024)) * 10) / (1024 * 1024));
    return t("att-size-mb", { value: tenths > 0 ? `${whole}.${tenths}` : `${whole}` });
  }
  if (byteLen >= 1024) {
    const whole = Math.floor(byteLen / 1024);
    const tenths = Math.floor(((byteLen % 1024) * 10) / 1024);
    return t("att-size-kb", { value: tenths > 0 ? `${whole}.${tenths}` : `${whole}` });
  }
  return t("att-size-bytes", { value: numFmt.format(byteLen) });
}

export function ownerAccentColor(
  isJoint: boolean,
  primaryOwnerColor?: string | null,
): string {
  return isJoint ? "var(--color-joint-accent)" : primaryOwnerColor || "var(--accent)";
}
