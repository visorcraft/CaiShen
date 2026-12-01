// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { describe, expect, it, vi } from "vitest";
import type { ComponentProps } from "react";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AddPersonDialog, OWNER_COLOR_SWATCHES } from "@/components/AddPersonDialog";
import { SettingsPeopleBlade } from "@/components/SettingsPeopleBlade";
import {
  SettingsPage,
  computePersonUsageCounts,
} from "@/components/SettingsPage";
import { ConfirmDialogProvider } from "@/components/ConfirmDialog";
import { ToastProvider } from "@/components/ToastProvider";
import { I18nProvider } from "@/i18n/I18nProvider";
import type {
  AccountRowDto,
  DeviceSettingsDto,
  PersonDetailDto,
  PersonDto,
} from "@/ipc/types";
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
        <ConfirmDialogProvider confirmBeforeDelete={false} lockEpoch={1}>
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
        </ConfirmDialogProvider>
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

    // Open-account warning shows in ConfirmDialog and does NOT block legitimate backend-allowed archiving.
    const partnerArchiveBtn = within(panel).getByTestId("settings-person-archive-btn-2");
    expect(partnerArchiveBtn).not.toBeDisabled();
    await user.click(partnerArchiveBtn);
    expect(await screen.findByTestId("confirm-dialog-warning")).toBeInTheDocument();
    await user.click(screen.getByTestId("confirm-dialog-confirm"));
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
    const targetBtn = within(swatchGroup).getByRole("radio", { name: "Amber" });
    expect(targetBtn).toHaveAttribute("data-swatch", targetSwatch);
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

const QA_PEOPLE: PersonDto[] = [
  {
    id: 1,
    legal_name: "qa-verify-primary-legal",
    preferred_name: "qa-verify-primary",
    kind: "adult",
    color: OWNER_COLOR_SWATCHES[0] ?? "#2D7FF9",
    relationship: "self",
    archived: false,
  },
  {
    id: 2,
    legal_name: "qa-verify-partner-legal",
    preferred_name: "qa-verify-partner",
    kind: "adult",
    color: OWNER_COLOR_SWATCHES[1] ?? "#00A878",
    relationship: "spouse",
    archived: false,
  },
  {
    id: 4,
    legal_name: "qa-verify-former-legal",
    preferred_name: "qa-verify-former",
    kind: "entity",
    color: OWNER_COLOR_SWATCHES[6] ?? "#64748B",
    relationship: "trust",
    archived: true,
  },
];

function freshPeople(people: readonly PersonDto[] = QA_PEOPLE): PersonDto[] {
  return people.map((person) => ({ ...person }));
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function personDetail(
  person: PersonDto,
  overrides: Partial<PersonDetailDto> = {},
): PersonDetailDto {
  return {
    id: person.id,
    legal_name: person.legal_name,
    preferred_name: person.preferred_name,
    kind: person.kind,
    color: person.color,
    relationship: person.relationship ?? null,
    has_dob: false,
    phone: null,
    email: null,
    address: null,
    has_tax_id: false,
    tax_id_kind: null,
    archived: person.archived,
    ...overrides,
  };
}

function renderPeopleBlade(props: ComponentProps<typeof SettingsPeopleBlade>) {
  const view = render(
    <I18nProvider initialLocale="en">
      <ConfirmDialogProvider confirmBeforeDelete={false} lockEpoch={props.lockEpoch ?? 1}>
        <ToastProvider>
          <SettingsPeopleBlade {...props} />
        </ToastProvider>
      </ConfirmDialogProvider>
    </I18nProvider>,
  );
  return {
    ...view,
    rerenderBlade(next: ComponentProps<typeof SettingsPeopleBlade>) {
      view.rerender(
        <I18nProvider initialLocale="en">
          <ConfirmDialogProvider confirmBeforeDelete={false} lockEpoch={next.lockEpoch ?? 1}>
            <ToastProvider>
              <SettingsPeopleBlade {...next} />
            </ToastProvider>
          </ConfirmDialogProvider>
        </I18nProvider>,
      );
    },
  };
}

function renderPersonDialog(props: ComponentProps<typeof AddPersonDialog>) {
  const view = render(
    <I18nProvider initialLocale="en">
      <ToastProvider>
        <AddPersonDialog {...props} />
      </ToastProvider>
    </I18nProvider>,
  );
  return {
    ...view,
    rerenderDialog(next: ComponentProps<typeof AddPersonDialog>) {
      view.rerender(
        <I18nProvider initialLocale="en">
          <ToastProvider>
            <AddPersonDialog {...next} />
          </ToastProvider>
        </I18nProvider>,
      );
    },
  };
}

function fillPersonNames(legal: string, preferred: string) {
  fireEvent.change(screen.getByLabelText("Legal name"), { target: { value: legal } });
  fireEvent.change(screen.getByLabelText("Preferred name"), {
    target: { value: preferred },
  });
}

describe("Settings household member add and edit", () => {
  it("adds the first household member from the header, records create_person, refreshes, and toasts", async () => {
    const user = userEvent.setup();
    const people: PersonDto[] = [];
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-28",
      people,
    });
    const onPeopleUpdated = vi.fn(async () => {});

    renderPeopleBlade({
      client: backend.client,
      people,
      accounts: [],
      lockEpoch: 1,
      onPeopleUpdated,
    });

    expect(screen.getByTestId("settings-people-empty")).toBeInTheDocument();
    const addBtn = screen.getByTestId("settings-people-add-btn");
    expect(addBtn).toBeEnabled();
    expect(addBtn).toHaveTextContent("Add person");

    await user.click(addBtn);
    const dialog = await screen.findByRole("dialog", { name: "Add person" });
    fillPersonNames("qa-verify-new-legal", "qa-verify-new");
    await user.click(within(dialog).getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(onPeopleUpdated).toHaveBeenCalledTimes(1);
    });
    const createCall = backend.calls.find((call) => call.command === "create_person");
    expect(createCall?.args).toEqual({
      req: {
        legal_name: "qa-verify-new-legal",
        preferred_name: "qa-verify-new",
        kind: "adult",
        color: OWNER_COLOR_SWATCHES[0] ?? "#2D7FF9",
        relationship: null,
      },
    });
    const card = await screen.findByTestId("settings-person-card-1");
    expect(within(card).getByText("qa-verify-new")).toBeInTheDocument();
    expect(screen.getByText("Added qa-verify-new.")).toBeInTheDocument();
    expect(screen.queryByTestId("settings-people-empty")).not.toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("keeps the new member and skips an error banner when the parent refresh rejects", async () => {
    const user = userEvent.setup();
    const people: PersonDto[] = [];
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-28",
      people,
    });
    const onPeopleUpdated = vi.fn(async () => {
      throw new Error("qa-verify-refresh-failed");
    });

    renderPeopleBlade({
      client: backend.client,
      people,
      accounts: [],
      lockEpoch: 1,
      onPeopleUpdated,
    });

    await user.click(screen.getByTestId("settings-people-add-btn"));
    fillPersonNames("qa-verify-refresh-legal", "qa-verify-refresh");
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(await screen.findByText("Added qa-verify-refresh.")).toBeInTheDocument();
    expect(screen.getByTestId("settings-person-card-1")).toHaveTextContent("qa-verify-refresh");
    expect(onPeopleUpdated).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.queryByText(/qa-verify-refresh-failed/)).not.toBeInTheDocument();
  });

  it("does not append a second card when create_person returns an existing id", async () => {
    const user = userEvent.setup();
    const people = freshPeople([QA_PEOPLE[0]!]);
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-28",
      people,
    });
    const onPeopleUpdated = vi.fn(async () => {});
    vi.spyOn(backend.client, "createPerson").mockResolvedValue({
      ...people[0]!,
      preferred_name: "qa-verify-duplicate",
    });

    renderPeopleBlade({
      client: backend.client,
      people,
      accounts: [],
      lockEpoch: 1,
      onPeopleUpdated,
    });

    await user.click(screen.getByTestId("settings-people-add-btn"));
    fillPersonNames("qa-verify-duplicate-legal", "qa-verify-duplicate");
    await user.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(onPeopleUpdated).toHaveBeenCalledTimes(1);
    });
    expect(screen.getAllByTestId("settings-person-card-1")).toHaveLength(1);
    expect(within(screen.getByTestId("settings-person-card-1")).getByText("qa-verify-primary")).toBeInTheDocument();
    expect(
      within(screen.getByTestId("settings-person-card-1")).queryByText("qa-verify-duplicate"),
    ).not.toBeInTheDocument();
  });

  it("patches only preferred_name and an explicit relationship clear", async () => {
    const user = userEvent.setup();
    const people = freshPeople();
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-28",
      people,
    });
    const onPeopleUpdated = vi.fn(async () => {});

    renderPeopleBlade({
      client: backend.client,
      people,
      accounts: [],
      lockEpoch: 1,
      onPeopleUpdated,
    });

    await user.click(screen.getByTestId("settings-person-edit-details-btn-1"));
    const dialog = await screen.findByRole("dialog", { name: "Edit person" });
    expect(within(dialog).getByLabelText("Legal name")).toHaveValue("qa-verify-primary-legal");
    expect(within(dialog).getByLabelText("Preferred name")).toHaveValue("qa-verify-primary");
    expect(within(dialog).getByLabelText("Relationship (optional)")).toHaveValue("self");
    expect(within(dialog).getByRole("button", { name: "Save" })).toBeDisabled();

    fireEvent.change(within(dialog).getByLabelText("Preferred name"), {
      target: { value: "qa-verify-nick" },
    });
    fireEvent.change(within(dialog).getByLabelText("Relationship (optional)"), {
      target: { value: "" },
    });
    expect(within(dialog).getByRole("button", { name: "Save" })).toBeEnabled();
    await user.click(within(dialog).getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(onPeopleUpdated).toHaveBeenCalledTimes(1);
    });
    const updates = backend.calls.filter((call) => call.command === "update_person");
    expect(updates).toHaveLength(1);
    expect(updates[0]?.args).toEqual({
      person_id: 1,
      patch: {
        preferred_name: "qa-verify-nick",
        relationship: null,
      },
    });
    const card = screen.getByTestId("settings-person-card-1");
    expect(within(card).getByText("qa-verify-nick")).toBeInTheDocument();
    expect(within(card).queryByText("self")).not.toBeInTheDocument();
    expect(screen.getByText("Updated qa-verify-nick.")).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("patches only kind and color, then refreshes the card", async () => {
    const user = userEvent.setup();
    const people = freshPeople();
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-28",
      people,
    });
    const onPeopleUpdated = vi.fn(async () => {});

    renderPeopleBlade({
      client: backend.client,
      people,
      accounts: [],
      lockEpoch: 1,
      onPeopleUpdated,
    });

    await user.click(screen.getByTestId("settings-person-edit-details-btn-1"));
    const dialog = await screen.findByRole("dialog", { name: "Edit person" });
    fireEvent.change(within(dialog).getByLabelText("Kind"), {
      target: { value: "entity" },
    });
    const swatchGroup = within(dialog).getByTestId("person-color-swatches");
    const target = within(swatchGroup)
      .getAllByRole("radio")
      .find((button) => button.getAttribute("aria-checked") !== "true");
    expect(target).toBeTruthy();
    const targetColor = target!.getAttribute("data-swatch");
    await user.click(target!);
    await user.click(within(dialog).getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(onPeopleUpdated).toHaveBeenCalledTimes(1);
    });
    const updates = backend.calls.filter((call) => call.command === "update_person");
    expect(updates).toHaveLength(1);
    expect(updates[0]?.args).toEqual({
      person_id: 1,
      patch: {
        kind: "entity",
        color: targetColor,
      },
    });
    const card = screen.getByTestId("settings-person-card-1");
    expect(within(card).getByText("Entity")).toBeInTheDocument();
    expect(within(card).getByText("self")).toBeInTheDocument();
    const hex = (targetColor ?? "").replace("#", "");
    const rgb = `rgb(${Number.parseInt(hex.slice(0, 2), 16)}, ${Number.parseInt(hex.slice(2, 4), 16)}, ${Number.parseInt(hex.slice(4, 6), 16)})`;
    expect(card.querySelector(".owner-dot")?.getAttribute("style") ?? "").toContain(rgb);
  });

  it("disables Save until an edit field actually changes, including after revert", async () => {
    const user = userEvent.setup();
    const people = freshPeople([QA_PEOPLE[0]!]);
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-28",
      people,
    });

    renderPeopleBlade({
      client: backend.client,
      people,
      accounts: [],
      lockEpoch: 1,
    });

    await user.click(screen.getByTestId("settings-person-edit-details-btn-1"));
    const dialog = await screen.findByRole("dialog", { name: "Edit person" });
    const preferred = within(dialog).getByLabelText("Preferred name");
    const save = within(dialog).getByRole("button", { name: "Save" });
    expect(save).toBeDisabled();

    fireEvent.change(preferred, { target: { value: "qa-verify-temp" } });
    expect(save).toBeEnabled();
    fireEvent.change(preferred, { target: { value: "qa-verify-primary" } });
    expect(save).toBeDisabled();

    fireEvent.submit(dialog.querySelector("form")!);
    expect(backend.calls.filter((call) => call.command === "update_person")).toHaveLength(0);
  });

  it("disables Add and Edit details on read-only mismatch and refuses dialog submit", async () => {
    const people = freshPeople();
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-28",
      people,
    });
    const updateSpy = vi.spyOn(backend.client, "updatePerson");
    const createSpy = vi.spyOn(backend.client, "createPerson");

    const props = {
      client: backend.client,
      people,
      accounts: [] as AccountRowDto[],
      lockEpoch: 1,
    };
    const { rerenderBlade } = renderPeopleBlade(props);
    fireEvent.click(screen.getByTestId("settings-people-add-btn"));
    expect(screen.getByRole("dialog", { name: "Add person" })).toBeInTheDocument();
    rerenderBlade({ ...props, isReadOnlyMismatch: true });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByTestId("settings-people-add-btn")).toBeDisabled();
    expect(screen.getByTestId("settings-person-edit-details-btn-1")).toBeDisabled();
    expect(screen.getByTestId("settings-person-edit-color-btn-1")).toBeDisabled();
    expect(screen.getByTestId("settings-person-archive-btn-1")).toBeDisabled();

    fireEvent.click(screen.getByTestId("settings-people-add-btn"));
    fireEvent.click(screen.getByTestId("settings-person-edit-details-btn-1"));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

    const onUpdated = vi.fn();
    const { rerenderDialog } = renderPersonDialog({
      open: true,
      client: backend.client,
      readOnly: true,
      personToEdit: people[0]!,
      onClose: vi.fn(),
      onUpdated,
      onLockedError: vi.fn(),
    });
    const editDialog = screen.getByRole("dialog", { name: "Edit person" });
    fireEvent.change(within(editDialog).getByLabelText("Preferred name"), {
      target: { value: "qa-verify-readonly" },
    });
    expect(within(editDialog).getByRole("button", { name: "Save" })).toBeDisabled();
    fireEvent.submit(editDialog.querySelector("form")!);
    expect(updateSpy).not.toHaveBeenCalled();
    expect(onUpdated).not.toHaveBeenCalled();

    rerenderDialog({
      open: true,
      client: backend.client,
      readOnly: true,
      personToEdit: null,
      onClose: vi.fn(),
      onCreated: vi.fn(),
      onLockedError: vi.fn(),
    });
    const createDialog = screen.getByRole("dialog", { name: "Add person" });
    fillPersonNames("qa-verify-readonly-legal", "qa-verify-readonly");
    expect(within(createDialog).getByRole("button", { name: "Save" })).toBeDisabled();
    fireEvent.submit(createDialog.querySelector("form")!);
    expect(createSpy).not.toHaveBeenCalled();
  });

  it("keeps the sole-active archive guard after an edit", async () => {
    const user = userEvent.setup();
    const people = freshPeople([QA_PEOPLE[0]!, QA_PEOPLE[2]!]);
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-28",
      people,
    });
    const onPeopleUpdated = vi.fn(async () => {});

    renderPeopleBlade({
      client: backend.client,
      people,
      accounts: [],
      lockEpoch: 1,
      onPeopleUpdated,
    });

    expect(screen.getByTestId("settings-person-archive-guard-1")).toHaveTextContent(
      /Sole active household member/i,
    );
    expect(screen.getByTestId("settings-person-archive-btn-1")).toBeDisabled();

    await user.click(screen.getByTestId("settings-person-edit-details-btn-1"));
    const dialog = await screen.findByRole("dialog", { name: "Edit person" });
    fireEvent.change(within(dialog).getByLabelText("Preferred name"), {
      target: { value: "qa-verify-solo-nick" },
    });
    await user.click(within(dialog).getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(onPeopleUpdated).toHaveBeenCalledTimes(1);
    });
    const card = screen.getByTestId("settings-person-card-1");
    expect(within(card).getByText("qa-verify-solo-nick")).toBeInTheDocument();
    expect(screen.getByTestId("settings-person-archive-guard-1")).toHaveTextContent(
      /Sole active household member/i,
    );
    expect(screen.getByTestId("settings-person-archive-btn-1")).toBeDisabled();
    expect(screen.getByTestId("settings-person-edit-color-btn-1")).toBeEnabled();
  });

  it("drops a late createPerson after lock or unmount with no toast, refresh, or error", async () => {
    const user = userEvent.setup();
    const people = freshPeople([QA_PEOPLE[0]!]);
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-28",
      people,
    });
    const pending = deferred<PersonDto>();
    vi.spyOn(backend.client, "createPerson").mockImplementation(() => pending.promise);
    const onPeopleUpdated = vi.fn(async () => {});
    const props = {
      client: backend.client,
      people,
      accounts: [] as AccountRowDto[],
      lockEpoch: 1,
      onPeopleUpdated,
    };
    const blade = renderPeopleBlade(props);

    await user.click(screen.getByTestId("settings-people-add-btn"));
    fillPersonNames("qa-verify-late-legal", "qa-verify-late");
    fireEvent.submit(screen.getByRole("dialog").querySelector("form")!);
    await waitFor(() => {
      expect(backend.client.createPerson).toHaveBeenCalledTimes(1);
    });

    blade.rerenderBlade({ ...props, lockEpoch: 2 });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

    await act(async () => {
      pending.resolve({
        id: 9,
        legal_name: "qa-verify-late-legal",
        preferred_name: "qa-verify-late",
        kind: "adult",
        color: OWNER_COLOR_SWATCHES[0] ?? "#2D7FF9",
        relationship: null,
        archived: false,
      });
      await pending.promise;
    });

    expect(onPeopleUpdated).not.toHaveBeenCalled();
    expect(screen.queryByText("Added qa-verify-late.")).not.toBeInTheDocument();
    expect(screen.queryByTestId("settings-person-card-9")).not.toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    blade.unmount();

    const pendingUnmount = deferred<PersonDto>();
    const unmountBackend = createMockBackend({
      unlocked: true,
      today: "2026-11-28",
      people: freshPeople([QA_PEOPLE[0]!]),
    });
    vi.spyOn(unmountBackend.client, "createPerson").mockImplementation(
      () => pendingUnmount.promise,
    );
    const onUnmountRefresh = vi.fn(async () => {});
    function UnmountShell({ show }: { show: boolean }) {
      return (
        <I18nProvider initialLocale="en">
          <ToastProvider>
            {show ? (
              <SettingsPeopleBlade
                client={unmountBackend.client}
                people={freshPeople([QA_PEOPLE[0]!])}
                accounts={[]}
                lockEpoch={1}
                onPeopleUpdated={onUnmountRefresh}
              />
            ) : null}
          </ToastProvider>
        </I18nProvider>
      );
    }
    const unmountView = render(<UnmountShell show />);
    await user.click(screen.getByTestId("settings-people-add-btn"));
    fillPersonNames("qa-verify-unmount-legal", "qa-verify-unmount");
    fireEvent.submit(screen.getByRole("dialog").querySelector("form")!);
    await waitFor(() => {
      expect(unmountBackend.client.createPerson).toHaveBeenCalledTimes(1);
    });
    unmountView.rerender(<UnmountShell show={false} />);
    await act(async () => {
      pendingUnmount.resolve({
        id: 8,
        legal_name: "qa-verify-unmount-legal",
        preferred_name: "qa-verify-unmount",
        kind: "adult",
        color: "#2D7FF9",
        relationship: null,
        archived: false,
      });
      await pendingUnmount.promise;
    });
    expect(onUnmountRefresh).not.toHaveBeenCalled();
    expect(screen.queryByText("Added qa-verify-unmount.")).not.toBeInTheDocument();
    expect(screen.queryByTestId("toast-card")).not.toBeInTheDocument();
  });

  it("drops a late updatePerson after lock, person switch, or rejection with no stale error", async () => {
    const user = userEvent.setup();
    const people = freshPeople();
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-28",
      people,
    });
    const pending = deferred<PersonDetailDto>();
    const updateSpy = vi
      .spyOn(backend.client, "updatePerson")
      .mockImplementation(() => pending.promise);
    const onPeopleUpdated = vi.fn(async () => {});
    const props = {
      client: backend.client,
      people,
      accounts: [] as AccountRowDto[],
      lockEpoch: 1,
      onPeopleUpdated,
    };
    const blade = renderPeopleBlade(props);

    await user.click(screen.getByTestId("settings-person-edit-details-btn-1"));
    fireEvent.change(screen.getByLabelText("Preferred name"), {
      target: { value: "qa-verify-locked-nick" },
    });
    fireEvent.submit(screen.getByRole("dialog").querySelector("form")!);
    await waitFor(() => {
      expect(updateSpy).toHaveBeenCalledWith(1, { preferred_name: "qa-verify-locked-nick" });
    });

    blade.rerenderBlade({ ...props, lockEpoch: 2 });
    await act(async () => {
      pending.reject(new Error("qa-verify-stale-error"));
      await pending.promise.catch(() => undefined);
    });
    expect(onPeopleUpdated).not.toHaveBeenCalled();
    expect(screen.queryByText(/Updated /)).not.toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.queryByText(/qa-verify-stale-error/)).not.toBeInTheDocument();
    expect(screen.getByTestId("settings-person-card-1")).toHaveTextContent("qa-verify-primary");

    const switchPending = deferred<PersonDetailDto>();
    updateSpy.mockImplementation(() => switchPending.promise);
    blade.rerenderBlade(props);
    await user.click(screen.getByTestId("settings-person-edit-details-btn-1"));
    fireEvent.change(screen.getByLabelText("Preferred name"), {
      target: { value: "qa-verify-switch-nick" },
    });
    fireEvent.submit(screen.getByRole("dialog").querySelector("form")!);
    await waitFor(() => {
      expect(updateSpy).toHaveBeenCalledWith(1, { preferred_name: "qa-verify-switch-nick" });
    });
    fireEvent.click(screen.getByTestId("settings-person-edit-details-btn-2"));
    expect(screen.getByRole("dialog", { name: "Edit person" })).toBeInTheDocument();
    expect(screen.getByLabelText("Preferred name")).toHaveValue("qa-verify-partner");

    await act(async () => {
      switchPending.reject(new Error("qa-verify-switch-error"));
      await switchPending.promise.catch(() => undefined);
    });
    expect(onPeopleUpdated).not.toHaveBeenCalled();
    expect(screen.queryByText(/Updated /)).not.toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.queryByText(/qa-verify-switch-error/)).not.toBeInTheDocument();
    expect(screen.getByTestId("settings-person-card-1")).toHaveTextContent("qa-verify-primary");
    expect(screen.getByLabelText("Preferred name")).toHaveValue("qa-verify-partner");
    blade.unmount();

    const directPending = deferred<PersonDetailDto>();
    const directBackend = createMockBackend({
      unlocked: true,
      today: "2026-11-28",
      people: freshPeople(),
    });
    const directUpdate = vi
      .spyOn(directBackend.client, "updatePerson")
      .mockImplementation(() => directPending.promise);
    const onUpdated = vi.fn();
    const personA = freshPeople()[0]!;
    const personB = freshPeople()[1]!;
    const dialogProps = {
      open: true,
      client: directBackend.client,
      lockEpoch: 3,
      personToEdit: personA,
      onClose: vi.fn(),
      onUpdated,
      onLockedError: vi.fn(),
    };
    const { rerenderDialog } = renderPersonDialog(dialogProps);
    fireEvent.change(screen.getByLabelText("Preferred name"), {
      target: { value: "qa-verify-direct-nick" },
    });
    fireEvent.submit(screen.getByRole("dialog").querySelector("form")!);
    await waitFor(() => {
      expect(directUpdate).toHaveBeenCalledTimes(1);
    });
    rerenderDialog({ ...dialogProps, lockEpoch: 4 });
    await act(async () => {
      directPending.reject(new Error("qa-verify-direct-error"));
      await directPending.promise.catch(() => undefined);
    });
    expect(onUpdated).not.toHaveBeenCalled();
    expect(screen.queryByText(/Updated /)).not.toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByRole("dialog", { name: "Edit person" })).toBeInTheDocument();

    const switchDirect = deferred<PersonDetailDto>();
    directUpdate.mockImplementation(() => switchDirect.promise);
    rerenderDialog({ ...dialogProps, lockEpoch: 4, personToEdit: personA });
    fireEvent.change(screen.getByLabelText("Preferred name"), {
      target: { value: "qa-verify-direct-switch" },
    });
    fireEvent.submit(screen.getByRole("dialog").querySelector("form")!);
    await waitFor(() => {
      expect(directUpdate).toHaveBeenCalledTimes(2);
    });
    rerenderDialog({ ...dialogProps, lockEpoch: 4, personToEdit: personB });
    expect(screen.getByLabelText("Preferred name")).toHaveValue("qa-verify-partner");
    await act(async () => {
      switchDirect.resolve(
        personDetail(personA, { preferred_name: "qa-verify-direct-switch" }),
      );
      await switchDirect.promise;
    });
    expect(onUpdated).not.toHaveBeenCalled();
    expect(screen.queryByText("Updated qa-verify-direct-switch.")).not.toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByLabelText("Legal name")).toHaveValue("qa-verify-partner-legal");
  });
});
