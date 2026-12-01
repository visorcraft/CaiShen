// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { computeFilteredFooter } from "@/components/RegisterGrid";
import type {
  AccountRowDto, BudgetViewDto, EducationFundingCurrencyTotalsDto, EducationOverviewDto,
  FooterDto, PolicyRowDto, PropertyRowDto,
} from "@/ipc/types";

export function includesVisibleOwner(
  ignored: ReadonlySet<number>,
  owners: readonly number[] | number | null | undefined,
): boolean {
  if (owners == null) return true;
  if (typeof owners === "number") return !ignored.has(owners);
  return owners.length === 0 || owners.some((owner) => !ignored.has(owner));
}

export function scopePersonRows<T>(
  rows: T[], ignored: ReadonlySet<number>,
  owners: (row: T) => readonly number[] | number | null | undefined,
): T[] {
  return ignored.size ? rows.filter((row) => includesVisibleOwner(ignored, owners(row))) : rows;
}

export function scopeAccountView<T, V extends { rows: T[]; footer: FooterDto }>(
  view: V & { rows: T[] },
  ignored: ReadonlySet<number>,
  account: (row: T) => AccountRowDto,
  personId: number | null,
  currency: string,
  today: string,
  owners: (row: T) => readonly number[] = (row) => account(row).owner_ids,
): V {
  if (!ignored.size) return view;
  const rows = scopePersonRows(view.rows, ignored, owners);
  if (rows.length === view.rows.length) return view;
  return {
    ...view,
    rows,
    footer: computeFilteredFooter(rows.map(account), view.footer, personId, currency, today),
  };
}

const fundingTotals = [
  "scholarship_minor", "grant_minor", "withdrawal_529_minor", "out_of_pocket_minor",
  "tuition_minor", "total_funding_minor", "net_out_of_pocket_gap_minor",
] as const;

export function scopeEducation(overview: EducationOverviewDto, ignored: ReadonlySet<number>) {
  if (!ignored.size) return overview;
  const per_person = scopePersonRows(overview.per_person, ignored, (row) => row.person_id);
  const currencyTotals = new Map<string, EducationFundingCurrencyTotalsDto>();
  for (const summary of per_person) {
    for (const total of summary.funding_by_currency) {
      const current = currencyTotals.get(total.currency_code);
      if (!current) {
        currencyTotals.set(total.currency_code, { ...total });
        continue;
      }
      for (const key of fundingTotals) current[key] = (BigInt(current[key]) + BigInt(total[key])).toString();
    }
  }
  return {
    ...overview,
    profiles: scopePersonRows(overview.profiles, ignored, (row) => row.person_id),
    courses: scopePersonRows(overview.courses, ignored, (row) => row.person_id),
    funding: scopePersonRows(overview.funding, ignored, (row) => row.person_id),
    per_person,
    total_courses_completed: per_person.reduce((sum, row) => sum + row.courses_completed, 0),
    total_courses_in_progress: per_person.reduce((sum, row) => sum + row.courses_in_progress, 0),
    total_courses_planned: per_person.reduce((sum, row) => sum + row.courses_planned, 0),
    total_courses_dropped: per_person.reduce((sum, row) => sum + row.courses_dropped, 0),
    total_completed_credits_bps: per_person.reduce((sum, row) => sum + row.completed_credits_bps, 0),
    total_funding_by_currency: [...currencyTotals.values()].sort((a, b) => a.currency_code.localeCompare(b.currency_code)),
  };
}

export function scopeBudget(
  view: BudgetViewDto, ignored: ReadonlySet<number>, accounts: readonly AccountRowDto[],
  properties: readonly PropertyRowDto[], policies: readonly PolicyRowDto[],
) {
  if (!ignored.size) return view;
  const ownersByAccount = new Map(accounts.map((row) => [row.id, row.owner_ids]));
  const ownersByProperty = new Map(properties.map((row) => [row.id, row.owner_ids]));
  const ownersByPolicy = new Map(policies.map((row) => [row.id, row.owner_ids]));
  const services = scopePersonRows(view.services, ignored, (row) =>
    ownersByProperty.get(row.property_id ?? 0) ?? ownersByAccount.get(row.pay_from_account_id ?? 0));
  const servicesInScope = new Set(services.map((row) => row.id));
  const lines = view.lines.filter((row) => {
    if (row.linked_service_id != null && !servicesInScope.has(row.linked_service_id)) return false;
    const policyOwners = row.linked_policy_ids.flatMap((id) => ownersByPolicy.get(id) ?? []);
    return includesVisibleOwner(ignored, ownersByAccount.get(row.linked_account_id ?? 0)
      ?? ownersByProperty.get(row.linked_property_id ?? 0)
      ?? (policyOwners.length ? policyOwners : ownersByAccount.get(row.pay_from_account_id ?? 0)));
  });
  const employments = scopePersonRows(view.employments, ignored, (row) => row.person_id);
  const income_lines = scopePersonRows(view.income_lines, ignored, (row) => row.person_id);
  const income = [...employments, ...income_lines].reduce((sum, row) => sum + BigInt(row.effective_monthly_minor), 0n);
  const bills = lines.reduce((sum, row) => sum + BigInt(row.effective_monthly_minor), 0n);
  const spending = lines.reduce((sum, row) =>
    sum + (row.tag === "debt_paydown" || row.tag === "transfer" ? 0n : BigInt(row.effective_monthly_minor)), 0n);
  const allowedLinks: Record<string, Set<number>> = {
    budget_line: new Set(lines.map((row) => row.id)),
    employment_payroll: new Set(employments.map((row) => row.id)),
    employment_retirement: new Set(employments.map((row) => row.id)),
    service: servicesInScope,
    service_login: servicesInScope,
  };
  return {
    ...view, lines, services, employments, income_lines,
    income_monthly_minor: income.toString(),
    bills_monthly_minor: bills.toString(),
    spending_monthly_minor: spending.toString(),
    after_bills_monthly_minor: (income - bills).toString(),
    after_spending_monthly_minor: (income - spending).toString(),
    annualized_income_minor: (income * 12n).toString(),
    annualized_bills_minor: (bills * 12n).toString(),
    annualized_spending_minor: (spending * 12n).toString(),
    annualized_after_bills_minor: ((income - bills) * 12n).toString(),
    housing_facts: scopePersonRows(view.housing_facts, ignored, (row) => ownersByProperty.get(row.property_id)),
    contribution_facts: scopePersonRows(view.contribution_facts, ignored, (row) => row.primary_owner_id),
    links: view.links.filter((row) => allowedLinks[row.source_kind]?.has(row.source_id) ?? true),
  };
}
