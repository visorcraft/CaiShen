// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { OWNER_COLOR_SWATCHES } from "@/components/AddPersonDialog";
import {
  SettingsPage,
  computePersonUsageCounts,
} from "@/components/SettingsPage";
import { ToastProvider } from "@/components/ToastProvider";
import { I18nProvider } from "@/i18n/I18nProvider";
import type { AccountRowDto, DeviceSettingsDto, PersonDto } from "@/ipc/types";
import { createMockBackend } from "./mockTransport";

const BASE_SETTINGS: DeviceSettingsDto = {
  theme: "system",
  density: "normal",
  high_contrast: false,
  reduced_motion: false,
  language: "en",
  recent_books: [],
  register_layouts: {},
  view_mode: "boxes",
};

const SAMPLE_PEOPLE: PersonDto[] = [
  {
    id: 1,
    legal_name: "qa-verify-primary-legal",
    preferred_name: "Primary",
    kind: "adult",
    color: OWNER_COLOR_SWATCHES[0] ?? "#2D7FF9",
    relationship: "self",
    archived: false,
  },
  {
    id: 2,
    legal_name: "qa-verify-partner-legal",
    preferred_name: "Partner",
    kind: "adult",
    color: OWNER_COLOR_SWATCHES[1] ?? "#00A878",
    relationship: "spouse",
    archived: false,
  },
  {
    id: 3,
    legal_name: "qa-verify-child-legal",
    preferred_name: "Junior",
    kind: "minor",
    color: OWNER_COLOR_SWATCHES[4] ?? "#A855F7",
    relationship: "child",
    archived: false,
  },
  {
    id: 4,
    legal_name: "qa-verify-former-legal",
    preferred_name: "Former",
    kind: "entity",
    color: OWNER_COLOR_SWATCHES[6] ?? "#64748B",
    relationship: "trust",
    archived: true,
  },
];

function makeAccount(
  overrides: Partial<AccountRowDto> & { id: number; name: string; owner_ids: number[] },
): AccountRowDto {
  return {
    kind: "checking",
    currency: "USD",
    currency_scale: 2,
    bucket: "cash",
    business: false,
    counts_toward_net_worth: true,
    opened_on: "2024-01-01",
    closed_on: null,
    last_checked: "2026-11-20",
    balance_minor: "100000",
    converted_balance_minor: "100000",
    staleness: "fresh",
    version: 1,
    has_secret_note: false,
    owner_names: [],
    is_joint: overrides.owner_ids.length > 1,
    ...overrides,
  };
}

describe("QoL Iteration 171: Settings -> People usage badges, archive safety guard & live color swatches", () => {
  describe("computePersonUsageCounts (pure helper)", () => {
    it("deduplicates primary + co-owner references, separates open vs closed, and tracks sole active person", () => {
      const counts = computePersonUsageCounts(SAMPLE_PEOPLE, [
        // Primary appears in both owner_person_id and additional_owner_ids + owner_ids: counted once.
        {
          owner_person_id: 1,
          additional_owner_ids: [1, 2],
          owner_ids: [1, 2, 1],
          closed_on: null,
        },
        // Open account owned solely by Primary.
        {
          owner_ids: [1],
          closed_on: null,
        },
        // Closed joint account for Primary + Partner.
        {
          owner_person_id: 1,
          additional_owner_ids: [2],
          closed_on: "2025-12-31",
        },
        // Closed account owned by Archived person 4.
        {
          owner_ids: [4],
          closed_on: "2024-06-01",
        },
      ]);

      expect(counts[1]).toEqual({
        openCount: 2,
        totalCount: 3,
        isOnlyActivePerson: false,
      });
      expect(counts[2]).toEqual({
        openCount: 1,
        totalCount: 2,
        isOnlyActivePerson: false,
      });
      expect(counts[3]).toEqual({
        openCount: 0,
        totalCount: 0,
        isOnlyActivePerson: false,
      });
      expect(counts[4]).toEqual({
        openCount: 0,
        totalCount: 1,
        isOnlyActivePerson: false,
      });
    });

    it("marks isOnlyActivePerson true only when a single non-archived household member exists", () => {
      const soloPeople: PersonDto[] = [SAMPLE_PEOPLE[0]!, SAMPLE_PEOPLE[3]!];
      const counts = computePersonUsageCounts(soloPeople, [
        { owner_ids: [1], closed_on: null },
      ]);

      expect(counts[1]?.isOnlyActivePerson).toBe(true);
      expect(counts[4]?.isOnlyActivePerson).toBe(false);
    });
  });

  it("renders usage badges, open-account archive warning, sole-active guard, and persists live swatch color updates with toast", async () => {
    const user = userEvent.setup();
    const accounts: AccountRowDto[] = [
      makeAccount({ id: 101, name: "Joint Checking", owner_ids: [1, 2] }),
      makeAccount({ id: 102, name: "Primary Savings", owner_ids: [1] }),
      makeAccount({
        id: 103,
        name: "Closed Trust Cash",
        owner_ids: [4],
        closed_on: "2025-05-01",
      }),
    ];

    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-28",
      people: SAMPLE_PEOPLE,
      accounts,
    });
    const updatePersonSpy = vi.spyOn(backend.client, "updatePerson");
    const archivePersonSpy = vi.spyOn(backend.client, "archivePerson");
    const onPeopleUpdated = vi.fn();

    render(
      <I18nProvider initialLocale="en">
        <ToastProvider>
          <SettingsPage
            client={backend.client}
            settings={BASE_SETTINGS}
            onUpdateSettings={vi.fn()}
            unlocked={true}
            initialBlade="people"
            onBack={vi.fn()}
            people={SAMPLE_PEOPLE}
            accounts={accounts}
            onPeopleUpdated={onPeopleUpdated}
          />
        </ToastProvider>
      </I18nProvider>,
    );

    const panel = await screen.findByTestId("settings-panel-people");
    expect(within(panel).getByRole("heading", { name: "People" })).toBeInTheDocument();

    // Per-person usage badges (open, closed-only, none) with tabular-nums class.
    const primaryUsage = within(panel).getByTestId("settings-person-usage-1");
    expect(primaryUsage).toHaveTextContent("2 open accounts");
    expect(primaryUsage.className).toContain("mono-num");

    const partnerUsage = within(panel).getByTestId("settings-person-usage-2");
    expect(partnerUsage).toHaveTextContent("1 open account");

    const juniorUsage = within(panel).getByTestId("settings-person-usage-3");
    expect(juniorUsage).toHaveTextContent("No accounts");

    const formerUsage = within(panel).getByTestId("settings-person-usage-4");
    expect(formerUsage).toHaveTextContent("1 closed account");

    // Inline open-account archive safety hint shown for Primary (2 open) and Partner (1 open),
    // NOT shown for Junior (0 open accounts).
    expect(within(panel).getByTestId("settings-person-archive-guard-1")).toHaveTextContent(
      /Owns 2 open accounts/i,
    );
    expect(within(panel).getByTestId("settings-person-archive-guard-2")).toHaveTextContent(
      /Owns 1 open account/i,
    );
    expect(
      within(panel).queryByTestId("settings-person-archive-guard-3"),
    ).not.toBeInTheDocument();

    // Open-account warning does NOT block legitimate backend-allowed archiving.
    const partnerArchiveBtn = within(panel).getByTestId("settings-person-archive-btn-2");
    expect(partnerArchiveBtn).not.toBeDisabled();
    await user.click(partnerArchiveBtn);
    await waitFor(() => {
      expect(archivePersonSpy).toHaveBeenCalledWith(2);
    });
    expect(await screen.findByText("Archived Partner.")).toBeInTheDocument();

    // Open the 10-swatch OWNER_COLOR_SWATCHES live picker for Primary.
    await user.click(within(panel).getByTestId("settings-person-edit-color-btn-1"));
    const swatchGroup = within(panel).getByTestId("settings-person-color-swatches-1");
    expect(swatchGroup).toHaveAttribute("role", "radiogroup");
    const swatchButtons = within(swatchGroup).getAllByRole("radio");
    expect(swatchButtons).toHaveLength(OWNER_COLOR_SWATCHES.length);
    expect(OWNER_COLOR_SWATCHES.length).toBeGreaterThanOrEqual(10);

    // Live owner chip preview renders Primary's name and updates on swatch click.
    const preview = within(panel).getByTestId("settings-person-chip-preview-1");
    expect(preview).toHaveTextContent("Primary");

    const targetSwatch = OWNER_COLOR_SWATCHES[3]!;
    const targetBtn = within(swatchGroup).getByRole("radio", { name: targetSwatch });
    await user.click(targetBtn);

    await waitFor(() => {
      expect(updatePersonSpy).toHaveBeenCalledWith(1, { color: targetSwatch });
    });
    expect(targetBtn).toHaveAttribute("aria-checked", "true");
    expect(await screen.findByText("Updated accent color for Primary.")).toBeInTheDocument();
    expect(onPeopleUpdated).toHaveBeenCalled();
  });

  it("blocks archiving the sole remaining active household member with a clear safety guard hint", async () => {
    const soloPeople: PersonDto[] = [SAMPLE_PEOPLE[0]!, SAMPLE_PEOPLE[3]!];
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-28",
      people: soloPeople,
      accounts: [],
    });

    render(
      <I18nProvider initialLocale="en">
        <ToastProvider>
          <SettingsPage
            client={backend.client}
            settings={BASE_SETTINGS}
            onUpdateSettings={vi.fn()}
            unlocked={true}
            initialBlade="people"
            onBack={vi.fn()}
            people={soloPeople}
            accounts={[]}
          />
        </ToastProvider>
      </I18nProvider>,
    );

    const panel = await screen.findByTestId("settings-panel-people");
    const guard = within(panel).getByTestId("settings-person-archive-guard-1");
    expect(guard).toHaveTextContent(/Sole active household member/i);
    expect(within(panel).getByTestId("settings-person-archive-btn-1")).toBeDisabled();
  });
});
