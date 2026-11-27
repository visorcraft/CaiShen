import type { StaticMessageId } from "@/i18n/keys";
import type { ActiveScreen } from "./appDefaults";

export interface ScreenNavSpec {
  readonly id: ActiveScreen;
  readonly labelKey: StaticMessageId;
}

export const SCREEN_NAV_SPECS: readonly ScreenNavSpec[] = [
  { id: "needs-review", labelKey: "nav-needs-review" },
  { id: "agenda", labelKey: "nav-agenda" },
  { id: "register", labelKey: "nav-register" },
  { id: "net-worth", labelKey: "nav-net-worth" },
  { id: "investments", labelKey: "nav-investments" },
  { id: "retirement", labelKey: "nav-retirement" },
  { id: "loans-property", labelKey: "nav-loans-property" },
  { id: "insurance-vehicles", labelKey: "nav-insurance-vehicles" },
  { id: "cards-cash", labelKey: "nav-cards-cash" },
  { id: "budget", labelKey: "nav-budget" },
  { id: "contributions", labelKey: "nav-contributions" },
  { id: "tax", labelKey: "nav-tax" },
  { id: "loyalty", labelKey: "nav-loyalty" },
  { id: "identity", labelKey: "nav-identity" },
  { id: "backup-export", labelKey: "nav-backup-export" },
] as const;

export const SCREEN_NAV_LABEL_KEY: Readonly<Record<ActiveScreen, StaticMessageId>> =
  Object.fromEntries(SCREEN_NAV_SPECS.map((spec) => [spec.id, spec.labelKey])) as Readonly<
    Record<ActiveScreen, StaticMessageId>
  >;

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
  readonly investmentsCount: number;
  readonly retirementCount: number;
  readonly loansPropertyCount: number;
  readonly insuranceVehiclesCount: number;
  readonly cardsCashCount: number;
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
    investments: counts.investmentsCount,
    retirement: counts.retirementCount,
    "loans-property": counts.loansPropertyCount,
    "insurance-vehicles": counts.insuranceVehiclesCount,
    "cards-cash": counts.cardsCashCount,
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
