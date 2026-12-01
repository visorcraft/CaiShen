// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { parseStrictBigInt } from "@/i18n/format";
import type { AccountRowDto, TaxPaymentDto } from "@/ipc/types";

export const MIN_TAX_YEAR = 1900;
export const MAX_TAX_YEAR = 2100;

export type TaxJurisdictionBucket = "federal" | "state" | "local" | "other";

export type TaxJurisdictionFilter = TaxJurisdictionBucket | "all";

export const TAX_JURISDICTION_BUCKETS: readonly TaxJurisdictionBucket[] = [
  "federal",
  "state",
  "local",
  "other",
] as const;

export type TaxPaymentJurisdictionInput = Partial<
  Pick<
    TaxPaymentDto,
    | "tax_year_id"
    | "installment_label"
    | "processor_name"
    | "site_url"
    | "notes"
    | "amount_minor"
    | "processor_fee_minor"
  >
> & {
  jurisdiction?: string | null;
  authority?: string | null;
  currency?: string | null;
  tax_year_label?: string | null;
};

export interface TaxJurisdictionResolveContext {
  /** Optional fallback label from the parent `TaxYearDto.label` (e.g. "Federal", "State"). */
  taxYearLabel?: string | null;
  /** Optional map of `tax_year_id -> label` when resolving across multiple tax years. */
  taxYearLabelByYearId?: ReadonlyMap<number, string | null | undefined>;
}

export interface TaxJurisdictionBucketSummary {
  bucket: TaxJurisdictionBucket;
  count: number;
  /** Exact BigInt sum of `amount_minor` credited to tax authorities (NEVER reduced by fees). */
  creditedMinor: bigint;
  /** Exact BigInt sum of `processor_fee_minor` charged on top (`>= 0n`). */
  feeMinor: bigint;
  /** Exact BigInt total outlay (`creditedMinor + feeMinor`). */
  totalOutlayMinor: bigint;
  /**
   * Exact BigInt half-away-from-zero share of `totalCreditedMinor` in basis points (`0n..10000n`).
   */
  shareBps: bigint;
}

export interface TaxJurisdictionBreakdown {
  baseCurrency: string;
  totalCount: number;
  totalCreditedMinor: bigint;
  totalFeeMinor: bigint;
  totalOutlayMinor: bigint;
  /** Populated jurisdiction buckets (`count > 0`) in canonical order. */
  buckets: TaxJurisdictionBucketSummary[];
  /** All four buckets indexed by `TaxJurisdictionBucket`. */
  byBucket: Record<TaxJurisdictionBucket, TaxJurisdictionBucketSummary>;
}

export type TaxPaymentFilterable = Pick<
  TaxPaymentDto,
  "tax_year_id" | "method_account_id"
> & {
  person_id?: number | null;
  owner_person_id?: number | null;
  owner_ids?: readonly number[] | null;
};

export interface TaxPaymentPersonResolveContext {
  /** Optional account list or map to resolve owners via `payment.method_account_id`. */
  accounts?:
    | readonly Pick<AccountRowDto, "id" | "owner_ids">[]
    | ReadonlyMap<number, Pick<AccountRowDto, "owner_ids">>;
  /** Optional fallback owner when the parent `TaxYearDto` belongs to a single person. */
  taxYearPersonId?: number | null;
  /** Optional map of `tax_year_id -> person_id` when resolving across multiple tax years. */
  taxYearPersonIdByYearId?: ReadonlyMap<number, number | null | undefined>;
}

/**
 * Clamps a numeric tax year into the safe `[1900, 2100]` stepper range.
 */
export function clampTaxYear(year: number): number {
  if (!Number.isFinite(year)) {
    return MIN_TAX_YEAR;
  }
  const rounded = Math.trunc(year);
  if (rounded < MIN_TAX_YEAR) return MIN_TAX_YEAR;
  if (rounded > MAX_TAX_YEAR) return MAX_TAX_YEAR;
  return rounded;
}

function buildAccountsMap(
  accounts: TaxPaymentPersonResolveContext["accounts"],
): ReadonlyMap<number, Pick<AccountRowDto, "owner_ids">> | null {
  if (!accounts) {
    return null;
  }
  if (accounts instanceof Map) {
    return accounts;
  }
  if (
    typeof (accounts as ReadonlyMap<number, Pick<AccountRowDto, "owner_ids">>).get === "function"
  ) {
    return accounts as ReadonlyMap<number, Pick<AccountRowDto, "owner_ids">>;
  }
  const map = new Map<number, Pick<AccountRowDto, "owner_ids">>();
  for (const acc of accounts as readonly Pick<AccountRowDto, "id" | "owner_ids">[]) {
    map.set(acc.id, acc);
  }
  return map;
}

function resolvePaymentPersonIdsWithMap(
  payment: TaxPaymentFilterable,
  accountsMap: ReadonlyMap<number, Pick<AccountRowDto, "owner_ids">> | null,
  context?: TaxPaymentPersonResolveContext,
): number[] {
  if (typeof payment.person_id === "number" && Number.isFinite(payment.person_id)) {
    return [payment.person_id];
  }
  if (typeof payment.owner_person_id === "number" && Number.isFinite(payment.owner_person_id)) {
    return [payment.owner_person_id];
  }
  if (Array.isArray(payment.owner_ids) && payment.owner_ids.length > 0) {
    const unique: number[] = [];
    for (const id of payment.owner_ids) {
      if (typeof id === "number" && Number.isFinite(id) && !unique.includes(id)) {
        unique.push(id);
      }
    }
    if (unique.length > 0) {
      return unique;
    }
  }
  if (payment.method_account_id != null && accountsMap) {
    const account = accountsMap.get(payment.method_account_id);
    if (account && account.owner_ids.length > 0) {
      const unique: number[] = [];
      for (const id of account.owner_ids) {
        if (typeof id === "number" && Number.isFinite(id) && !unique.includes(id)) {
          unique.push(id);
        }
      }
      if (unique.length > 0) {
        return unique;
      }
    }
  }
  if (context?.taxYearPersonIdByYearId) {
    const mappedOwner = context.taxYearPersonIdByYearId.get(payment.tax_year_id);
    if (typeof mappedOwner === "number" && Number.isFinite(mappedOwner)) {
      return [mappedOwner];
    }
  }
  if (typeof context?.taxYearPersonId === "number" && Number.isFinite(context.taxYearPersonId)) {
    return [context.taxYearPersonId];
  }
  return [];
}

export function excludeIgnoredTaxPayments<T extends TaxPaymentFilterable>(
  payments: readonly T[],
  ignored: ReadonlySet<number>,
  context: TaxPaymentPersonResolveContext,
): readonly T[] {
  if (!ignored.size) return payments;
  const accountsMap = buildAccountsMap(context?.accounts);
  return payments.filter((payment) => {
    const owners = resolvePaymentPersonIdsWithMap(payment, accountsMap, context);
    return owners.length === 0 || owners.some((id) => !ignored.has(id));
  });
}

/**
 * Computes live per-person payment counts across `payments` with zero extra IPC.
 * Resolves direct `person_id` / `owner_person_id` / `owner_ids`, falling back to
 * `method_account_id` account owners and optional parent `TaxYearDto.person_id`.
 */
export function computeTaxPaymentPersonCounts(
  payments: readonly TaxPaymentFilterable[],
  context?: TaxPaymentPersonResolveContext,
): Map<number, number> {
  const counts = new Map<number, number>();
  const accountsMap = buildAccountsMap(context?.accounts);
  for (const payment of payments) {
    const ownerIds = resolvePaymentPersonIdsWithMap(payment, accountsMap, context);
    for (const personId of ownerIds) {
      counts.set(personId, (counts.get(personId) ?? 0) + 1);
    }
  }
  return counts;
}

/**
 * Pure zero-IPC filter for tax payments by `personId`.
 * Returns all payments when `personId === null`.
 */
export function filterTaxPaymentsByPerson<T extends TaxPaymentFilterable>(
  payments: readonly T[],
  personId: number | null,
  context?: TaxPaymentPersonResolveContext,
): T[] {
  if (personId === null) {
    return [...payments];
  }
  const accountsMap = buildAccountsMap(context?.accounts);
  return payments.filter((payment) =>
    resolvePaymentPersonIdsWithMap(payment, accountsMap, context).includes(personId),
  );
}

const LOCAL_JURISDICTION_RE =
  /\b(local|city|county|municipal|municipality|borough|township|village|parish|school\s+district|nyc|philly)\b/i;

const FEDERAL_JURISDICTION_RE =
  /\b(federal|fed|irs|eftps|payusatax|pay1040|acipayments|aci\s+payments|direct\s+pay|us\s+treasury|treasury|1040|1040-es|us\s+tax)\b/i;

const FEDERAL_URL_RE = /(?:^|[/.])(irs\.gov|eftps\.gov|payusatax\.com|pay1040\.com)\b/i;

const STATE_JURISDICTION_RE =
  /\b(state|ftb|franchise\s+tax\s+board|dor|dept\.?\s+of\s+revenue|department\s+of\s+revenue|nys\s+tax|ny\s+state|ca\s+state|california|texas|florida|new\s+york|illinois|massachusetts|virginia|washington|oregon|colorado|georgia|north\s+carolina|new\s+jersey|pennsylvania|ohio|michigan|minnesota|arizona|maryland|connecticut|indiana|wisconsin|utah|nevada|state\s+tax)\b/i;

const STATE_URL_RE =
  /(?:^|[/.])(ftb\.ca\.gov|tax\.ny\.gov|dor\.[a-z]{2}\.gov|revenue\.[a-z]{2}\.gov|tax\.[a-z]{2}\.gov)\b/i;

const EXPLICIT_OTHER_RE = /\b(other|foreign|international|misc|miscellaneous)\b/i;

function classifyJurisdictionText(raw: string | null | undefined): TaxJurisdictionBucket | null {
  const trimmed = raw?.trim();
  if (!trimmed) {
    return null;
  }
  const lower = trimmed.toLowerCase();
  if (lower === "federal" || lower === "fed" || lower === "irs") {
    return "federal";
  }
  if (lower === "state") {
    return "state";
  }
  if (lower === "local" || lower === "city" || lower === "county" || lower === "municipal") {
    return "local";
  }
  if (lower === "other" || lower === "foreign" || lower === "international") {
    return "other";
  }
  if (LOCAL_JURISDICTION_RE.test(trimmed)) {
    return "local";
  }
  if (STATE_JURISDICTION_RE.test(trimmed) || STATE_URL_RE.test(trimmed)) {
    return "state";
  }
  if (FEDERAL_JURISDICTION_RE.test(trimmed) || FEDERAL_URL_RE.test(trimmed)) {
    return "federal";
  }
  if (EXPLICIT_OTHER_RE.test(trimmed)) {
    return "other";
  }
  return null;
}

/**
 * Classifies a tax payment into `"federal" | "state" | "local" | "other"`.
 * Checks explicit `jurisdiction` / `authority` first, then payment metadata
 * (`installment_label`, `processor_name`, `site_url`, `notes`), and finally
 * falls back to the parent tax year label when provided.
 */
export function classifyTaxJurisdiction(
  payment: TaxPaymentJurisdictionInput,
  context?: TaxJurisdictionResolveContext,
): TaxJurisdictionBucket {
  const directCandidates = [
    payment.jurisdiction,
    payment.authority,
    payment.installment_label,
    payment.processor_name,
    payment.site_url,
    payment.notes,
  ];
  for (const candidate of directCandidates) {
    const matched = classifyJurisdictionText(candidate);
    if (matched !== null) {
      return matched;
    }
  }
  // If an explicit non-empty jurisdiction or authority was provided but didn't
  // match federal/state/local, keep it in "other" rather than inheriting taxYearLabel.
  if (payment.jurisdiction?.trim() || payment.authority?.trim()) {
    return "other";
  }
  const yearLabel =
    payment.tax_year_label ??
    (payment.tax_year_id !== undefined
      ? context?.taxYearLabelByYearId?.get(payment.tax_year_id)
      : undefined) ??
    context?.taxYearLabel;
  const fromYear = classifyJurisdictionText(yearLabel);
  return fromYear ?? "other";
}

function emptyBucketSummary(bucket: TaxJurisdictionBucket): TaxJurisdictionBucketSummary {
  return {
    bucket,
    count: 0,
    creditedMinor: 0n,
    feeMinor: 0n,
    totalOutlayMinor: 0n,
    shareBps: 0n,
  };
}

/**
 * Exact BigInt half-away-from-zero basis-point share (`0n..10000n`) of `part / total`.
 * Uses zero JS floating-point arithmetic.
 */
function computeShareBps(part: bigint, total: bigint): bigint {
  if (part <= 0n || total <= 0n) {
    return 0n;
  }
  return (2n * part * 10000n + total) / (2n * total);
}

/**
 * Groups tax payments by jurisdiction (`federal` / `state` / `local` / `other`) using
 * exact BigInt arithmetic strictly obeying CaiShen's processor-fee-on-top rule:
 * - `creditedMinor` = sum of `amount_minor` (NEVER subtracting `processor_fee_minor`)
 * - `feeMinor` = sum of `processor_fee_minor` (`>= 0n`)
 * - `totalOutlayMinor` = `creditedMinor + feeMinor`
 * - `shareBps` = exact BigInt half-away-from-zero share of total credited tax.
 */
export function computeTaxJurisdictionBreakdown(
  payments: readonly TaxPaymentJurisdictionInput[],
  baseCurrency: string,
  context?: TaxJurisdictionResolveContext,
): TaxJurisdictionBreakdown {
  const normalizedBase = baseCurrency.trim().toUpperCase();
  const byBucket: Record<TaxJurisdictionBucket, TaxJurisdictionBucketSummary> = {
    federal: emptyBucketSummary("federal"),
    state: emptyBucketSummary("state"),
    local: emptyBucketSummary("local"),
    other: emptyBucketSummary("other"),
  };

  let totalCount = 0;
  let totalCreditedMinor = 0n;
  let totalFeeMinor = 0n;

  for (const payment of payments) {
    const bucket = classifyTaxJurisdiction(payment, context);
    const entry = byBucket[bucket];
    entry.count += 1;
    totalCount += 1;

    const paymentCurrency = payment.currency?.trim().toUpperCase();
    if (paymentCurrency && normalizedBase && paymentCurrency !== normalizedBase) {
      continue;
    }

    const credited = parseStrictBigInt(payment.amount_minor ?? "") ?? 0n;
    const rawFee = parseStrictBigInt(payment.processor_fee_minor ?? "") ?? 0n;
    const fee = rawFee > 0n ? rawFee : 0n;

    entry.creditedMinor += credited;
    entry.feeMinor += fee;
    totalCreditedMinor += credited;
    totalFeeMinor += fee;
  }

  const buckets: TaxJurisdictionBucketSummary[] = [];
  for (const bucketKey of TAX_JURISDICTION_BUCKETS) {
    const entry = byBucket[bucketKey];
    entry.totalOutlayMinor = entry.creditedMinor + entry.feeMinor;
    entry.shareBps = computeShareBps(entry.creditedMinor, totalCreditedMinor);
    if (entry.count > 0) {
      buckets.push(entry);
    }
  }

  return {
    baseCurrency,
    totalCount,
    totalCreditedMinor,
    totalFeeMinor,
    totalOutlayMinor: totalCreditedMinor + totalFeeMinor,
    buckets,
    byBucket,
  };
}

/**
 * Pure zero-IPC filter for tax payments by jurisdiction bucket.
 * Composes cleanly with `filterTaxPaymentsByPerson`.
 * Returns all payments when `jurisdictionFilter` is `null` or `"all"`.
 */
export function filterTaxPaymentsByJurisdiction<T extends TaxPaymentJurisdictionInput>(
  payments: readonly T[],
  jurisdictionFilter: TaxJurisdictionFilter | null,
  context?: TaxJurisdictionResolveContext,
): T[] {
  if (jurisdictionFilter === null || jurisdictionFilter === "all") {
    return [...payments];
  }
  return payments.filter(
    (payment) => classifyTaxJurisdiction(payment, context) === jurisdictionFilter,
  );
}
