import type { StaticMessageId } from "@/i18n/keys";
import type { ActiveScreen } from "./appDefaults";

export interface ScreenNavSpec {
  readonly id: ActiveScreen;
  readonly labelKey: StaticMessageId;
}

/**
 * Main left-sidebar navigation order:
 * - "Net worth" sits near the top above "Register"
 * - "Credit cards" then "Bank accounts" sit right below "Register"
 * - "Retirement", "Education", and "Benefits" are dedicated pages
 * - "Assets & property" includes properties, vehicles, and loans
 * - "Insurance" is pure insurance policies
 * - "Agenda" sits below "Identity & scores"
 * - "Backup & export" lives inside Settings rather than the main sidebar
 */
export const SCREEN_NAV_SPECS: readonly ScreenNavSpec[] = [
  { id: "needs-review", labelKey: "nav-needs-review" },
  { id: "net-worth", labelKey: "nav-net-worth" },
  { id: "register", labelKey: "nav-register" },
  { id: "credit-cards", labelKey: "nav-credit-cards" },
  { id: "bank-accounts", labelKey: "nav-bank-accounts" },
  { id: "investments", labelKey: "nav-investments" },
  { id: "retirement", labelKey: "nav-retirement" },
  { id: "education", labelKey: "nav-education" },
  { id: "benefits", labelKey: "nav-benefits" },
  { id: "assets-property", labelKey: "nav-assets-property" },
  { id: "insurance", labelKey: "nav-insurance" },
  { id: "budget", labelKey: "nav-budget" },
  { id: "contributions", labelKey: "nav-contributions" },
  { id: "tax", labelKey: "nav-tax" },
  { id: "loyalty", labelKey: "nav-loyalty" },
  { id: "identity", labelKey: "nav-identity" },
  { id: "agenda", labelKey: "nav-agenda" },
] as const;

export const SCREEN_NAV_LABEL_KEY: Readonly<Record<ActiveScreen, StaticMessageId>> = {
  ...(Object.fromEntries(SCREEN_NAV_SPECS.map((spec) => [spec.id, spec.labelKey])) as Record<
    Exclude<ActiveScreen, "backup-export">,
    StaticMessageId
  >),
  "backup-export": "nav-backup-export",
};

export interface NavItem {
  readonly id: ActiveScreen;
  readonly labelKey: StaticMessageId;
  readonly count?: number;
}

export interface NavCountsInput {
  readonly reviewCount: number;
  readonly agendaCount: number;
  readonly registerCount: number;
  readonly netWorthCount: number;
  readonly creditCardsCount: number;
  readonly bankAccountsCount: number;
  readonly investmentsCount: number;
  readonly retirementCount: number;
  readonly educationCount: number;
  readonly benefitsCount: number;
  readonly assetsPropertyCount: number;
  readonly insuranceCount: number;
  readonly budgetCount: number;
  readonly contributionsCount: number;
  readonly taxCount: number;
  readonly loyaltyCount: number;
  readonly identityCount: number;
}

export function buildNavItems(counts: NavCountsInput): NavItem[] {
  const countByScreen: Partial<Record<ActiveScreen, number>> = {
    "needs-review": counts.reviewCount,
    agenda: counts.agendaCount,
    register: counts.registerCount,
    "net-worth": counts.netWorthCount,
    "credit-cards": counts.creditCardsCount,
    "bank-accounts": counts.bankAccountsCount,
    investments: counts.investmentsCount,
    retirement: counts.retirementCount,
    education: counts.educationCount,
    benefits: counts.benefitsCount,
    "assets-property": counts.assetsPropertyCount,
    insurance: counts.insuranceCount,
    budget: counts.budgetCount,
    contributions: counts.contributionsCount,
    tax: counts.taxCount,
    loyalty: counts.loyaltyCount,
    identity: counts.identityCount,
  };
  return SCREEN_NAV_SPECS.map((spec) => {
    const count = countByScreen[spec.id];
    return count === undefined ? spec : { ...spec, count };
  });
}
