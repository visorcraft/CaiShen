import type { StaticMessageId } from "@/i18n/keys";
import type { ActiveScreen } from "./appDefaults";

export type NavGroupId = "overview" | "accounts" | "wealth" | "planning";

export const NAV_GROUP_ORDER = [
  "overview",
  "accounts",
  "wealth",
  "planning",
] as const satisfies readonly NavGroupId[];

export const NAV_GROUP_ID_SET: ReadonlySet<string> = new Set<string>(NAV_GROUP_ORDER);

export interface ScreenNavSpec {
  readonly id: ActiveScreen;
  readonly labelKey: StaticMessageId;
  readonly icon: ActiveScreen;
  readonly group: NavGroupId;
}

export const NAV_GROUP_LABEL_KEY: Readonly<Record<NavGroupId, StaticMessageId>> = {
  overview: "nav-group-overview",
  accounts: "nav-group-accounts",
  wealth: "nav-group-wealth",
  planning: "nav-group-planning",
};

export type AltNavDigit = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9;

export const ALT_NUMBER_SCREENS: Readonly<Record<AltNavDigit, ActiveScreen>> = {
  1: "needs-review",
  2: "net-worth",
  3: "register",
  4: "credit-cards",
  5: "bank-accounts",
  6: "investments",
  7: "retirement",
  8: "education",
  9: "benefits",
};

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
  { id: "needs-review", labelKey: "nav-needs-review", icon: "needs-review", group: "overview" },
  { id: "net-worth", labelKey: "nav-net-worth", icon: "net-worth", group: "overview" },
  { id: "register", labelKey: "nav-register", icon: "register", group: "overview" },
  { id: "credit-cards", labelKey: "nav-credit-cards", icon: "credit-cards", group: "accounts" },
  { id: "bank-accounts", labelKey: "nav-bank-accounts", icon: "bank-accounts", group: "accounts" },
  { id: "investments", labelKey: "nav-investments", icon: "investments", group: "accounts" },
  { id: "retirement", labelKey: "nav-retirement", icon: "retirement", group: "accounts" },
  { id: "education", labelKey: "nav-education", icon: "education", group: "accounts" },
  { id: "benefits", labelKey: "nav-benefits", icon: "benefits", group: "accounts" },
  { id: "assets-property", labelKey: "nav-assets-property", icon: "assets-property", group: "wealth" },
  { id: "insurance", labelKey: "nav-insurance", icon: "insurance", group: "wealth" },
  { id: "budget", labelKey: "nav-budget", icon: "budget", group: "planning" },
  { id: "contributions", labelKey: "nav-contributions", icon: "contributions", group: "planning" },
  { id: "tax", labelKey: "nav-tax", icon: "tax", group: "planning" },
  { id: "loyalty", labelKey: "nav-loyalty", icon: "loyalty", group: "planning" },
  { id: "identity", labelKey: "nav-identity", icon: "identity", group: "planning" },
  { id: "agenda", labelKey: "nav-agenda", icon: "agenda", group: "planning" },
] as const;

const SIDEBAR_GROUP_BY_ENTRY = new Map<string, NavGroupId>(
  NAV_GROUP_ORDER.map((group) => [`group-${group}`, group]),
);
const NAV_SPEC_BY_ENTRY = new Map<string, ScreenNavSpec>(
  SCREEN_NAV_SPECS.map((spec) => [spec.id, spec]),
);

export function sidebarEntryGroup(entry: string | undefined): NavGroupId | undefined {
  return entry === undefined ? undefined : SIDEBAR_GROUP_BY_ENTRY.get(entry);
}

export function sidebarEntryLabel(entry: string): StaticMessageId {
  const group = sidebarEntryGroup(entry);
  return group ? NAV_GROUP_LABEL_KEY[group] : NAV_SPEC_BY_ENTRY.get(entry)!.labelKey;
}

export function normalizeSidebarLayout(raw?: readonly string[]): string[] {
  const layout = Array.from(new Set(raw ?? [])).filter(
    (entry) => SIDEBAR_GROUP_BY_ENTRY.has(entry) || NAV_SPEC_BY_ENTRY.has(entry),
  );
  if (!sidebarEntryGroup(layout[0])) {
    const firstHeader = `group-${NAV_GROUP_ORDER[0]}`;
    const existing = layout.indexOf(firstHeader);
    if (existing >= 0) layout.splice(existing, 1);
    layout.unshift(firstHeader);
  }
  for (const group of NAV_GROUP_ORDER) {
    const header = `group-${group}`;
    if (!layout.includes(header)) layout.push(header);
    let end = layout.indexOf(header) + 1;
    while (end < layout.length && !sidebarEntryGroup(layout[end])) end += 1;
    const missing = SCREEN_NAV_SPECS.filter(
      (spec) => spec.group === group && !layout.includes(spec.id),
    );
    layout.splice(end, 0, ...missing.map((spec) => spec.id));
  }
  return layout;
}

export function moveSidebarEntry(
  layout: readonly string[],
  source: string,
  target: string | undefined,
  after: boolean,
): readonly string[] {
  if (target === undefined || source === target) return layout;
  const start = layout.indexOf(source);
  const targetIndex = layout.indexOf(target);
  if (start < 0 || targetIndex < 0) return layout;

  let end = start + 1;
  let destination = targetIndex;
  if (sidebarEntryGroup(source)) {
    while (end < layout.length && !sidebarEntryGroup(layout[end])) end += 1;
    while (destination > 0 && !sidebarEntryGroup(layout[destination])) destination -= 1;
    if (after) {
      destination += 1;
      while (destination < layout.length && !sidebarEntryGroup(layout[destination])) {
        destination += 1;
      }
    }
  } else {
    destination = Math.max(1, destination + Number(after));
  }
  if (destination >= start && destination <= end) return layout;

  const next = [...layout];
  const moved = next.splice(start, end - start);
  next.splice(destination > start ? destination - moved.length : destination, 0, ...moved);
  return next;
}

export const OPTIONAL_NAV_SCREENS = [
  "education",
  "benefits",
  "insurance",
  "contributions",
  "tax",
  "loyalty",
  "identity",
] as const satisfies readonly ActiveScreen[];

export function normalizeHiddenNavScreens(raw?: readonly string[]): string[] {
  return Array.isArray(raw) ? OPTIONAL_NAV_SCREENS.filter((id) => raw.includes(id)) : [];
}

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
  readonly icon: ActiveScreen;
  readonly group: NavGroupId;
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
