// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import type { AccountRowDto, RetirementEducationRowDto } from "@/ipc/types";

export type RetirementTaxTreatment = "tax_deferred" | "tax_free" | "hsa_other";

const TAX_DEFERRED_CODES = new Set([
  "traditional_ira",
  "traditional",
  "ira",
  "401k",
  "k401",
  "403b",
  "457b",
  "457",
  "rollover",
  "rollover_ira",
  "sep_ira",
  "sep",
  "simple_ira",
  "simple",
  "solo_401k",
  "tsp",
  "pension",
  "traditional_401k",
  "traditional_403b",
  "traditional_457b",
  "traditional_tsp",
  "pre_tax",
  "pretax",
  "defined_benefit",
  "annuity",
]);

function normalizeToken(raw: string | null | undefined): string {
  return (raw ?? "")
    .trim()
    .toLowerCase()
    .replace(/[()]/g, "")
    .replace(/[\s-]+/g, "_");
}

function classifyNormalizedSubtype(normalized: string): RetirementTaxTreatment | null {
  if (!normalized) {
    return null;
  }
  if (/(^|_)roth($|_)/.test(normalized)) {
    return "tax_free";
  }
  if (/(^|_)hsa($|_)/.test(normalized) || normalized === "health_savings" || normalized === "other") {
    return "hsa_other";
  }
  if (
    TAX_DEFERRED_CODES.has(normalized) ||
    normalized.startsWith("traditional_") ||
    normalized.startsWith("rollover_") ||
    normalized.startsWith("sep_") ||
    normalized.startsWith("simple_") ||
    normalized.startsWith("pre_tax_") ||
    normalized.startsWith("pretax_") ||
    /(^|_)401_?k($|_)/.test(normalized) ||
    /(^|_)403_?b($|_)/.test(normalized) ||
    /(^|_)457_?b?($|_)/.test(normalized) ||
    /(^|_)(pension|tsp|ira|annuity)($|_)/.test(normalized)
  ) {
    return "tax_deferred";
  }
  return null;
}

function classifyFallbackName(name: string | null | undefined): RetirementTaxTreatment {
  const cleaned = (name ?? "").trim().toLowerCase().replace(/[()]/g, "");
  if (!cleaned) {
    return "hsa_other";
  }
  if (/\broth\b/.test(cleaned) || cleaned.includes("roth_") || cleaned.includes("_roth")) {
    return "tax_free";
  }
  if (/\bhsa\b/.test(cleaned) || /health\s+savings/.test(cleaned)) {
    return "hsa_other";
  }
  if (
    /\b(401k|403b|457b?|tsp|pension|traditional|rollover|sep|simple|ira|pre[\s-]?tax|annuity)\b/.test(
      cleaned,
    )
  ) {
    return "tax_deferred";
  }
  return "hsa_other";
}

function extractAccount(row: RetirementEducationRowDto | AccountRowDto): AccountRowDto {
  return "account" in row ? row.account : row;
}

/**
 * Maps a raw retirement subtype string into one of three canonical tax-treatment buckets:
 * - `tax_free`: Roth IRA, Roth 401(k), Roth 403(b), Roth TSP, or custom Roth subtypes.
 * - `tax_deferred`: 401(k), 403(b), 457(b), Traditional/Rollover/SEP/SIMPLE IRA, TSP, Pension, Annuity.
 * - `hsa_other`: HSA, Other, unset, or unrecognized subtypes.
 */
export function classifyRetirementSubtype(
  subtype: string | null | undefined,
): RetirementTaxTreatment {
  const normalized = normalizeToken(subtype);
  return classifyNormalizedSubtype(normalized) ?? "hsa_other";
}

/**
 * Deterministically classifies a retirement account into one of three canonical
 * tax-treatment buckets, inspecting `subtype`, then `subtype_label`, then account name.
 */
export function classifyRetirementTaxTreatment(
  row: RetirementEducationRowDto | AccountRowDto,
): RetirementTaxTreatment {
  const account = extractAccount(row);
  const subtypeNorm = normalizeToken(account.subtype);
  if (subtypeNorm) {
    const fromSubtype = classifyNormalizedSubtype(subtypeNorm);
    if (fromSubtype !== null) {
      return fromSubtype;
    }
  }
  if ("subtype_label" in row) {
    const labelNorm = normalizeToken(row.subtype_label);
    if (labelNorm) {
      const fromLabel = classifyNormalizedSubtype(labelNorm);
      if (fromLabel !== null) {
        return fromLabel;
      }
    }
  }
  return classifyFallbackName(account.name);
}
