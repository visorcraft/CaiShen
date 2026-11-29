// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { afterEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { App } from "@/App";
import { AccountNotesBox } from "@/components/AccountNotesBox";
import { BackupExportScreen } from "@/components/BackupExportScreen";
import { ContextMenuProvider } from "@/components/ContextMenu";
import { LoyaltyScreen } from "@/components/LoyaltyScreen";
import { NetWorthSnapshotCompare } from "@/components/NetWorthSnapshotCompare";
import { PersonRequiredGate } from "@/components/PersonRequiredGate";
import { RetirementEducationScreen } from "@/components/RetirementEducationScreen";
import { SettingsPeopleBlade } from "@/components/SettingsPeopleBlade";
import { SignupBonusPanel } from "@/components/SignupBonusPanel";
import { ToastProvider } from "@/components/ToastProvider";
import { I18nProvider } from "@/i18n/I18nProvider";
import type {
  AuditLogEntryDto,
  BackupResultDto,
  BeneficiaryDto,
  DeviceSettingsDto,
  LoyaltyProgramDto,
  PersonDetailDto,
  PersonDto,
  RetirementEducationViewDto,
  SignupBonusViewDto,
  SnapshotDto,
} from "@/ipc/types";
import { createMockBackend, makeQaRow } from "./mockTransport";

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function makeSnapshot(id: number, asOf: string, totalMinor: string, cashMinor: string): SnapshotDto {
  return {
    id,
    as_of: asOf,
    origin: "computed",
    revised: false,
    include_entities: true,
    total_minor: totalMinor,
    unallocated_minor: "0",
    buckets: [{ bucket: "cash", total_minor: cashMinor }],
    gaps: [],
  };
}

function makePerson(id: number, name: string, color = "#2D7FF9"): PersonDto {
  return {
    id,
    legal_name: name,
    preferred_name: name,
    kind: "adult",
    color,
    relationship: "Self",
    archived: false,
  };
}

function makeLoyaltyProgram(overrides: Partial<LoyaltyProgramDto> = {}): LoyaltyProgramDto {
  return {
    id: 41,
    version: 1,
    name: "QA SkyMiles",
    kind: "airline",
    unit: "miles",
    owner_ids: [1],
    owners: [{ person_id: 1, preferred_name: "QA Primary", color: "#2D7FF9", position: 0, share_weight: 100 }],
    is_joint: false,
    balance: "25000",
    balance_as_of: "2026-11-28",
    last_checked: "2026-11-28T00:00:00Z",
    staleness: "fresh",
    expiration_policy: null,
    next_expiration_on: null,
    next_expiration_amount: null,
    linked_accounts: [],
    login_url: null,
    login_username: null,
    notes: null,
    ...overrides,
  };
}

function makeSignupBonus(overrides: Partial<SignupBonusViewDto> = {}): SignupBonusViewDto {
  return {
    id: 91,
    version: 1,
    account_id: 501,
    account_name: "QA Rewards Card",
    account_kind: "credit_card",
    account_currency: "USD",
    title: "QA Welcome Offer",
    status: "active",
    started_on: "2026-10-01",
    window_days: 90,
    deadline_on: "2026-12-30",
    effective_deadline_on: "2026-12-30",
    days_remaining: 32,
    reward_kind: "cash",
    reward_cash_minor: "50000",
    reward_currency: "USD",
    reward_points: null,
    reward_unit: null,
    reward_text: null,
    received_on: null,
    notes: null,
    all_requirements_met: false,
    earliest_open_deadline: "2026-12-30",
    requirements: [
      {
        id: 901,
        bonus_id: 91,
        sort_order: 0,
        kind: "spend",
        label: "Minimum spend",
        target_amount_minor: "400000",
        current_amount_minor: "100000",
        currency_code: "USD",
        target_count: null,
        current_count: 0,
        unit_label: null,
        window_days: 90,
        deadline_on: "2026-12-30",
        effective_deadline_on: "2026-12-30",
        days_remaining: 32,
        completed: false,
        satisfied: false,
        progress_bps: 2500,
        notes: null,
      },
    ],
    ...overrides,
  };
}

afterEach(() => {
  window.localStorage.clear();
  vi.restoreAllMocks();
});

describe("Round 2 Cross-Screen Mutation & State-Cohesion Sweep", () => {
  it("NetWorthSnapshotCompare advances 'to' when a new snapshot arrives while pinned to previous latest, and recovers when a selected snapshot is deleted", () => {
    const s1 = makeSnapshot(1, "2026-09-01", "10000000", "10000000");
    const s2 = makeSnapshot(2, "2026-10-01", "12000000", "12000000");
    const s3 = makeSnapshot(3, "2026-11-28", "15000000", "15000000");

    const { rerender } = render(
      <I18nProvider initialLocale="en">
        <NetWorthSnapshotCompare
          snapshots={[s1, s2]}
          reportingCurrency="USD"
          reportingScale={2}
          open={true}
          lockEpoch={1}
        />
      </I18nProvider>,
    );

    const fromSelect = screen.getByTestId("nw-compare-from-select") as HTMLSelectElement;
    const toSelect = screen.getByTestId("nw-compare-to-select") as HTMLSelectElement;

    // Explicitly pin from=S1 and to=S2 (previous latest).
    fireEvent.change(fromSelect, { target: { value: "1" } });
    fireEvent.change(toSelect, { target: { value: "2" } });
    expect(fromSelect.value).toBe("1");
    expect(toSelect.value).toBe("2");
    expect(screen.getByTestId("nw-compare-delta-net_worth")).toHaveTextContent("+$20,000.00");

    // Record a NEW latest snapshot S3 while panel is open: `from` stays S1, `to` advances to S3.
    rerender(
      <I18nProvider initialLocale="en">
        <NetWorthSnapshotCompare
          snapshots={[s1, s2, s3]}
          reportingCurrency="USD"
          reportingScale={2}
          open={true}
          lockEpoch={1}
        />
      </I18nProvider>,
    );

    expect((screen.getByTestId("nw-compare-from-select") as HTMLSelectElement).value).toBe("1");
    expect((screen.getByTestId("nw-compare-to-select") as HTMLSelectElement).value).toBe("3");
    expect(screen.getByTestId("nw-compare-delta-net_worth")).toHaveTextContent("+$50,000.00");

    // Delete S1 while it is selected as `from`: picker must never point to nonexistent ID 1.
    rerender(
      <I18nProvider initialLocale="en">
        <NetWorthSnapshotCompare
          snapshots={[s2, s3]}
          reportingCurrency="USD"
          reportingScale={2}
          open={true}
          lockEpoch={1}
        />
      </I18nProvider>,
    );

    expect((screen.getByTestId("nw-compare-from-select") as HTMLSelectElement).value).toBe("2");
    expect((screen.getByTestId("nw-compare-to-select") as HTMLSelectElement).value).toBe("3");
    expect(screen.getByTestId("nw-compare-delta-net_worth")).toHaveTextContent("+$30,000.00");
  });

  it("SettingsPeopleBlade guards rapid double-click color updates and fences post-await updates across lockEpoch", async () => {
    const backend = createMockBackend({ unlocked: true, today: "2026-11-28" });
    const person = makePerson(1, "QA Alice", "#2D7FF9");
    const pending = deferred<PersonDetailDto>();
    const updateSpy = vi
      .spyOn(backend.client, "updatePerson")
      .mockImplementation(() => pending.promise);
    const onPeopleUpdated = vi.fn();

    const { rerender } = render(
      <I18nProvider initialLocale="en">
        <ToastProvider>
          <SettingsPeopleBlade
            client={backend.client}
            people={[person]}
            accounts={[]}
            lockEpoch={1}
            onPeopleUpdated={onPeopleUpdated}
          />
        </ToastProvider>
      </I18nProvider>,
    );

    fireEvent.click(screen.getByTestId("settings-person-edit-color-btn-1"));
    const swatchGroup = screen.getByTestId("settings-person-color-swatches-1");
    const swatches = within(swatchGroup).getAllByRole("radio");
    const secondSwatch = swatches[1]!;

    // Synchronous double-click before React re-renders must only invoke updatePerson once.
    fireEvent.click(secondSwatch);
    fireEvent.click(secondSwatch);
    expect(updateSpy).toHaveBeenCalledTimes(1);

    // Advance lockEpoch while updatePerson is still in flight.
    rerender(
      <I18nProvider initialLocale="en">
        <ToastProvider>
          <SettingsPeopleBlade
            client={backend.client}
            people={[person]}
            accounts={[]}
            lockEpoch={2}
            onPeopleUpdated={onPeopleUpdated}
          />
        </ToastProvider>
      </I18nProvider>,
    );

    await act(async () => {
      pending.resolve({
        ...person,
        color: secondSwatch.getAttribute("data-swatch") ?? "#10B981",
        has_dob: false,
        has_tax_id: false,
      });
      await pending.promise;
    });

    // Post-await callback must be fenced out because lockEpoch changed.
    expect(onPeopleUpdated).not.toHaveBeenCalled();
  });

  it("PersonRequiredGate guards rapid double-submit, fences lockEpoch, and propagates new person into App state", async () => {
    const backend = createMockBackend({ unlocked: true, today: "2026-11-28" });
    const pending = deferred<PersonDto>();
    const createSpy = vi
      .spyOn(backend.client, "createPerson")
      .mockImplementation(() => pending.promise);
    const onPersonCreated = vi.fn();

    const { rerender, unmount } = render(
      <I18nProvider initialLocale="en">
        <ToastProvider>
          <PersonRequiredGate
            screenTitle="Accounts"
            onAddPerson={vi.fn()}
            client={backend.client}
            onPersonCreated={onPersonCreated}
            lockEpoch={1}
          />
        </ToastProvider>
      </I18nProvider>,
    );

    const input = screen.getByTestId("person-gate-name-input");
    fireEvent.change(input, { target: { value: "QA First Member" } });

    const form = screen.getByTestId("person-gate-quick-form");
    // Rapid double-submit before re-render must fire createPerson only once.
    fireEvent.submit(form);
    fireEvent.submit(form);
    expect(createSpy).toHaveBeenCalledTimes(1);

    // Lock mid-flight: resolving must not invoke onPersonCreated.
    rerender(
      <I18nProvider initialLocale="en">
        <ToastProvider>
          <PersonRequiredGate
            screenTitle="Accounts"
            onAddPerson={vi.fn()}
            client={backend.client}
            onPersonCreated={onPersonCreated}
            lockEpoch={2}
          />
        </ToastProvider>
      </I18nProvider>,
    );

    await act(async () => {
      pending.resolve(makePerson(9, "QA First Member"));
      await pending.promise;
    });

    expect(onPersonCreated).not.toHaveBeenCalled();
    unmount();

    // End-to-end propagation in App: zero people on a person-gated screen -> quick-add -> gate clears.
    const appBackend = createMockBackend({
      unlocked: true,
      today: "2026-11-28",
      people: [],
      accounts: [],
    });
    const appCreateSpy = vi.spyOn(appBackend.client, "createPerson");

    render(<App client={appBackend.client} />);

    await screen.findByRole("heading", { name: "Needs review" });
    fireEvent.keyDown(window, { key: "j", ctrlKey: true });
    fireEvent.click(await screen.findByTestId("command-palette-item-nav-loyalty"));

    await waitFor(() => {
      expect(screen.getByTestId("person-required-gate")).toBeInTheDocument();
    });

    fireEvent.change(screen.getByTestId("person-gate-name-input"), {
      target: { value: "QA Household Owner" },
    });
    fireEvent.click(screen.getByTestId("person-gate-quick-submit"));

    await waitFor(() => {
      expect(appCreateSpy).toHaveBeenCalledTimes(1);
    });
    await waitFor(() => {
      expect(screen.queryByTestId("person-required-gate")).not.toBeInTheDocument();
    });
  });

  it("SettingsPage 'Reset view & layout defaults' coherently syncs all visual, view, and sidebar layout state in App", async () => {
    window.localStorage.setItem("caishen.sidebarCollapsed", "true");
    window.localStorage.setItem(
      "caishen.sidebar.collapsedSections",
      JSON.stringify({ accounts: true, household: true }),
    );

    const customSettings: DeviceSettingsDto = {
      theme: "oled-black",
      language: "en",
      high_contrast: true,
      reduced_motion: true,
      density: "compact",
      register_layouts: {
        register: { order: ["name", "balance"], hidden: ["last4"], widths: { name: 300 } },
      },
      recent_books: ["/books/qa-keep.caishen"],
      view_mode: "spreadsheet",
      default_start_screen: "register",
      default_account_status: "open",
      show_zero_balances: false,
      show_sidebar_counts: false,
      confirm_before_delete: true,
      inline_quick_save_on_enter: true,
      date_format: "locale",
      mask_amounts: true,
      clipboard_clear_seconds: 30,
    };

    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-28",
      settings: customSettings,
      accounts: [makeQaRow({ id: 1, name: "QA Checking" })],
    });
    const saveSpy = vi.spyOn(backend.client, "saveDeviceSettings");

    render(<App client={backend.client} />);

    await waitFor(() => {
      expect(document.documentElement.dataset.theme).toBe("oled-black");
    });

    // Sidebar starts collapsed from persisted localStorage.
    expect(document.querySelector(".app-shell--sidebar-collapsed")).not.toBeNull();

    // Open Settings -> Appearance -> Reset view & layout defaults -> Confirm.
    fireEvent.keyDown(window, { key: "j", ctrlKey: true });
    fireEvent.click(await screen.findByTestId("command-palette-item-settings-appearance"));
    await waitFor(() => {
      expect(screen.getByTestId("settings-reset-layout-trigger-btn")).toBeInTheDocument();
    });
    fireEvent.click(screen.getByTestId("settings-reset-layout-trigger-btn"));
    fireEvent.click(screen.getByTestId("settings-reset-layout-confirm-btn"));

    await waitFor(() => {
      expect(saveSpy).toHaveBeenCalled();
    });

    const lastSaved = saveSpy.mock.calls.at(-1)?.[0];
    expect(lastSaved).toMatchObject({
      theme: "system",
      density: "normal",
      high_contrast: false,
      reduced_motion: false,
      view_mode: "boxes",
      show_zero_balances: true,
      show_sidebar_counts: true,
      mask_amounts: false,
      register_layouts: {},
    });

    expect(document.documentElement.dataset.density).toBe("normal");
    expect(document.documentElement.dataset.contrast).toBeUndefined();
    expect(document.documentElement.dataset.motion).toBe("normal");
    expect(document.documentElement.dataset.viewMode).toBe("boxes");
    expect(document.documentElement.dataset.maskAmounts).toBe("false");
    expect(window.localStorage.getItem("caishen.sidebarCollapsed")).toBeNull();
    expect(window.localStorage.getItem("caishen.sidebar.collapsedSections")).toBeNull();

    // Return to main shell and verify sidebar & sections are expanded.
    fireEvent.click(screen.getByTestId("settings-back-btn"));
    await waitFor(() => {
      expect(document.querySelector(".app-shell--sidebar-collapsed")).toBeNull();
    });
  });

  it("SignupBonusPanel quick +$X spend guards rapid double-click and fences lockEpoch", async () => {
    const backend = createMockBackend({ unlocked: true, today: "2026-11-28" });
    const pending = deferred<SignupBonusViewDto>();
    const progressSpy = vi
      .spyOn(backend.client, "updateSignupBonusRequirementProgress")
      .mockImplementation(() => pending.promise);
    const onDataUpdated = vi.fn().mockResolvedValue(undefined);
    const account = makeQaRow({ id: 501, name: "QA Rewards Card", kind: "credit_card" });
    const bonus = makeSignupBonus();

    const { rerender } = render(
      <I18nProvider initialLocale="en">
        <ToastProvider>
          <SignupBonusPanel
            client={backend.client}
            account={account}
            bonuses={[bonus]}
            today="2026-11-28"
            lockEpoch={1}
            onDataUpdated={onDataUpdated}
            onLockedError={vi.fn()}
          />
        </ToastProvider>
      </I18nProvider>,
    );

    const plus50Btn = screen.getByTestId("sub-quick-spend-preset-901-50");
    // Rapid synchronous double-click must only invoke updateSignupBonusRequirementProgress once.
    fireEvent.click(plus50Btn);
    fireEvent.click(plus50Btn);
    expect(progressSpy).toHaveBeenCalledTimes(1);

    // Lock mid-flight: resolving must not trigger onDataUpdated and must re-enable controls on new epoch.
    rerender(
      <I18nProvider initialLocale="en">
        <ToastProvider>
          <SignupBonusPanel
            client={backend.client}
            account={account}
            bonuses={[bonus]}
            today="2026-11-28"
            lockEpoch={2}
            onDataUpdated={onDataUpdated}
            onLockedError={vi.fn()}
          />
        </ToastProvider>
      </I18nProvider>,
    );

    await act(async () => {
      pending.resolve(bonus);
      await pending.promise;
    });

    expect(onDataUpdated).not.toHaveBeenCalled();
    expect(screen.getByTestId("sub-quick-spend-preset-901-50")).not.toBeDisabled();
  });

  it("LoyaltyScreen quick +/- points guards rapid double-click per program and fences lockEpoch", async () => {
    const backend = createMockBackend({ unlocked: true, today: "2026-11-28" });
    const prog = makeLoyaltyProgram();
    const pending = deferred<LoyaltyProgramDto>();
    const saveSpy = vi
      .spyOn(backend.client, "saveLoyaltyBalance")
      .mockImplementation(() => pending.promise);
    const onDataUpdated = vi.fn().mockResolvedValue(undefined);

    const { rerender } = render(
      <I18nProvider initialLocale="en">
        <ToastProvider>
          <ContextMenuProvider>
            <LoyaltyScreen
              client={backend.client}
              programs={[prog]}
              activities={[]}
              people={[makePerson(1, "QA Primary")]}
              accounts={[]}
              today="2026-11-28"
              lockEpoch={1}
              onDataUpdated={onDataUpdated}
              onLockedError={vi.fn()}
            />
          </ContextMenuProvider>
        </ToastProvider>
      </I18nProvider>,
    );

    const plus1kBtn = screen.getByTestId("loy-quick-adjust-preset-41-plus-1000");
    // Synchronous double-click must only invoke saveLoyaltyBalance once.
    fireEvent.click(plus1kBtn);
    fireEvent.click(plus1kBtn);
    expect(saveSpy).toHaveBeenCalledTimes(1);

    // Lock mid-flight: resolving must not invoke onDataUpdated.
    rerender(
      <I18nProvider initialLocale="en">
        <ToastProvider>
          <ContextMenuProvider>
            <LoyaltyScreen
              client={backend.client}
              programs={[prog]}
              activities={[]}
              people={[makePerson(1, "QA Primary")]}
              accounts={[]}
              today="2026-11-28"
              lockEpoch={2}
              onDataUpdated={onDataUpdated}
              onLockedError={vi.fn()}
            />
          </ContextMenuProvider>
        </ToastProvider>
      </I18nProvider>,
    );

    await act(async () => {
      pending.resolve({ ...prog, balance: "26000", version: 2 });
      await pending.promise;
    });

    expect(onDataUpdated).not.toHaveBeenCalled();
    expect(screen.getByTestId("loy-quick-adjust-preset-41-plus-1000")).not.toBeDisabled();
  });

  it("BackupExportScreen transitions freshness from Overdue/Never to Backed up today and fences listAuditLog across lockEpoch", async () => {
    const backend = createMockBackend({ unlocked: true, today: "2026-11-28" });
    const auditDeferred = deferred<AuditLogEntryDto[]>();
    const listAuditSpy = vi
      .spyOn(backend.client, "listAuditLog")
      .mockImplementationOnce(() => auditDeferred.promise)
      .mockResolvedValueOnce([]);
    const backupResult: BackupResultDto = {
      dest_path: "/tmp/qa-backup-dest",
      files_copied: 4,
      bytes_copied: 4096,
    };
    const backupSpy = vi.spyOn(backend.client, "backupBook").mockResolvedValue(backupResult);

    const { rerender } = render(
      <I18nProvider initialLocale="en">
        <ToastProvider>
          <BackupExportScreen
            client={backend.client}
            exportable={{ book_name: "QA Book", registers: ["account"] }}
            today="2026-11-28"
            lockEpoch={1}
            onLockedError={vi.fn()}
          />
        </ToastProvider>
      </I18nProvider>,
    );

    expect(listAuditSpy).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("bk-freshness-card")).toHaveAttribute("data-freshness", "never");

    // Lock before first listAuditLog resolves -> stale audit entry must NOT leak into epoch 2.
    rerender(
      <I18nProvider initialLocale="en">
        <ToastProvider>
          <BackupExportScreen
            client={backend.client}
            exportable={{ book_name: "QA Book", registers: ["account"] }}
            today="2026-11-28"
            lockEpoch={2}
            onLockedError={vi.fn()}
          />
        </ToastProvider>
      </I18nProvider>,
    );

    await act(async () => {
      auditDeferred.resolve([
        {
          id: 1,
          recorded_at: "2026-09-01T10:00:00Z",
          actor_token_id: null,
          tool_name: "backup_book",
          action: "backup_book",
          entity_table: "book",
          record_id: null,
          summary: "Encrypted backup",
        },
      ]);
      await auditDeferred.promise;
    });

    expect(screen.getByTestId("bk-freshness-card")).toHaveAttribute("data-freshness", "never");

    // Completing a backup immediately transitions the freshness card to fresh ("Backed up today").
    const destInput = screen.getByTestId("bk-dest-path-input");
    fireEvent.change(destInput, { target: { value: "/tmp/qa-backup-dest" } });
    fireEvent.submit(screen.getByTestId("bk-backup-form"));

    await waitFor(() => {
      expect(backupSpy).toHaveBeenCalledTimes(1);
      expect(screen.getByTestId("bk-freshness-card")).toHaveAttribute("data-freshness", "fresh");
    });
    expect(screen.getByTestId("bk-freshness-badge")).toHaveTextContent(/Backed up today/i);
  });

  it("CommandPalette quick actions persist via saveDeviceSettings, reflect in shell/DOM, and announce via LiveAnnouncer", async () => {
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-28",
      accounts: [makeQaRow({ id: 1, name: "QA Checking", balance_minor: "10000" })],
    });
    const saveSpy = vi.spyOn(backend.client, "saveDeviceSettings");

    render(<App client={backend.client} />);

    await screen.findByRole("heading", { name: "Needs review" });

    const openPalette = () => {
      fireEvent.keyDown(window, { key: "j", ctrlKey: true });
      expect(screen.getByTestId("command-palette")).toBeInTheDocument();
    };

    // 1. Boxes -> Spreadsheet
    openPalette();
    fireEvent.click(screen.getByTestId("command-palette-item-action-toggle-view-mode"));
    await waitFor(() => {
      expect(document.documentElement.dataset.viewMode).toBe("spreadsheet");
      expect(screen.getByTestId("live-announcer")).toHaveTextContent(/Spreadsheet/i);
    });
    expect(saveSpy.mock.calls.at(-1)?.[0].view_mode).toBe("spreadsheet");

    // 2. Hide $0 balances
    openPalette();
    fireEvent.click(screen.getByTestId("palette-item-action-hide-zero"));
    await waitFor(() => {
      expect(saveSpy.mock.calls.at(-1)?.[0].show_zero_balances).toBe(false);
      expect(screen.getByTestId("live-announcer")).toHaveTextContent(/zero-balance/i);
    });

    // 3. Compact Sidebar
    openPalette();
    fireEvent.click(screen.getByTestId("command-palette-item-action-toggle-sidebar"));
    await waitFor(() => {
      expect(document.querySelector(".app-shell--sidebar-collapsed")).not.toBeNull();
      expect(screen.getByTestId("live-announcer")).toHaveTextContent(/Sidebar collapsed/i);
    });

    // 4. High Contrast
    openPalette();
    fireEvent.click(screen.getByTestId("palette-item-action-contrast"));
    await waitFor(() => {
      expect(document.documentElement.dataset.contrast).toBe("high");
      expect(saveSpy.mock.calls.at(-1)?.[0].high_contrast).toBe(true);
      expect(screen.getByTestId("live-announcer")).toHaveTextContent(/High contrast enabled/i);
    });

    // 5. Cycle Density (normal -> spacious)
    openPalette();
    fireEvent.click(screen.getByTestId("palette-item-action-density"));
    await waitFor(() => {
      expect(document.documentElement.dataset.density).toBe("spacious");
      expect(saveSpy.mock.calls.at(-1)?.[0].density).toBe("spacious");
      expect(screen.getByTestId("live-announcer")).toHaveTextContent(/Spacious/i);
    });

    // 6. Language (en -> th)
    openPalette();
    fireEvent.click(screen.getByTestId("palette-item-action-locale"));
    await waitFor(() => {
      expect(saveSpy.mock.calls.at(-1)?.[0].language).toBe("th");
      expect(screen.getByTestId("live-announcer").textContent?.trim().length).toBeGreaterThan(0);
    });
  });

  it("AccountNotesBox and RetirementEducationScreen BeneficiariesEditor guard double-click saves and fence lockEpoch", async () => {
    const backend = createMockBackend({ unlocked: true, today: "2026-11-28" });
    const account = makeQaRow({ id: 701, name: "QA 401k", kind: "retirement", notes: "Initial" });
    const notesDeferred = deferred<typeof account>();
    const notesSpy = vi
      .spyOn(backend.client, "updateAccountNotes")
      .mockImplementation(() => notesDeferred.promise);
    const onNotesUpdated = vi.fn().mockResolvedValue(undefined);

    const { rerender: rerenderNotes } = render(
      <I18nProvider initialLocale="en">
        <ToastProvider>
          <AccountNotesBox
            client={backend.client}
            account={account}
            lockEpoch={1}
            onDataUpdated={onNotesUpdated}
            onLockedError={vi.fn()}
          />
        </ToastProvider>
      </I18nProvider>,
    );

    const notesInput = screen.getByTestId("account-notes-input-701") as HTMLTextAreaElement;
    fireEvent.change(notesInput, { target: { value: "Updated note text" } });

    const notesSaveBtn = screen.getByTestId("account-notes-save-701");
    // Rapid synchronous double-click must only invoke updateAccountNotes once.
    fireEvent.click(notesSaveBtn);
    fireEvent.click(notesSaveBtn);
    expect(notesSpy).toHaveBeenCalledTimes(1);

    // Lock mid-flight: draft resets and resolving old promise does not fire onNotesUpdated.
    rerenderNotes(
      <I18nProvider initialLocale="en">
        <ToastProvider>
          <AccountNotesBox
            client={backend.client}
            account={account}
            lockEpoch={2}
            onDataUpdated={onNotesUpdated}
            onLockedError={vi.fn()}
          />
        </ToastProvider>
      </I18nProvider>,
    );

    expect((screen.getByTestId("account-notes-input-701") as HTMLTextAreaElement).value).toBe(
      "Initial",
    );

    await act(async () => {
      notesDeferred.resolve({ ...account, version: 2, notes: "Updated note text" });
      await notesDeferred.promise;
    });

    expect(onNotesUpdated).not.toHaveBeenCalled();

    // RetirementEducationScreen BeneficiariesEditor double-click + lockEpoch fencing
    const benDeferred = deferred<BeneficiaryDto[]>();
    const benSpy = vi
      .spyOn(backend.client, "setAccountBeneficiaries")
      .mockImplementation(() => benDeferred.promise);
    const onBenUpdated = vi.fn().mockResolvedValue(undefined);
    const view: RetirementEducationViewDto = {
      rows: [
        {
          account,
          has_account_number: false,
          accepts_employer_contributions: false,
          ytd_employee_contributions_minor: "0",
          beneficiaries: [],
        },
      ],
      footer: {
        visible_total_minor: "100000",
        household_total_minor: "100000",
        visible_excluded_count: 0,
        household_excluded_count: 0,
        credit_limit_total_minor: "0",
        pending_total_minor: "0",
        annual_fee_total_minor: "0",
      },
      snapshot: null,
    };

    const { rerender: rerenderRet } = render(
      <I18nProvider initialLocale="en">
        <ToastProvider>
          <ContextMenuProvider>
            <RetirementEducationScreen
              client={backend.client}
              view={view}
              subtypes={[]}
              people={[makePerson(1, "QA Alice")]}
              signupBonuses={[]}
              today="2026-11-28"
              reportingCurrency="USD"
              reportingScale={2}
              lockEpoch={1}
              onDataUpdated={onBenUpdated}
              onLockedError={vi.fn()}
              onSelectRow={vi.fn()}
            />
          </ContextMenuProvider>
        </ToastProvider>
      </I18nProvider>,
    );

    const retirement = within(screen.getByTestId(`ret-row-${account.id}`));
    fireEvent.click(retirement.getByRole("button", { name: "Edit" }));
    const saveBenBtn = screen.getByRole("button", { name: /Save beneficiaries/i });
    fireEvent.click(saveBenBtn);
    fireEvent.click(saveBenBtn);
    expect(benSpy).toHaveBeenCalledTimes(1);

    rerenderRet(
      <I18nProvider initialLocale="en">
        <ToastProvider>
          <ContextMenuProvider>
            <RetirementEducationScreen
              client={backend.client}
              view={view}
              subtypes={[]}
              people={[makePerson(1, "QA Alice")]}
              signupBonuses={[]}
              today="2026-11-28"
              reportingCurrency="USD"
              reportingScale={2}
              lockEpoch={2}
              onDataUpdated={onBenUpdated}
              onLockedError={vi.fn()}
              onSelectRow={vi.fn()}
            />
          </ContextMenuProvider>
        </ToastProvider>
      </I18nProvider>,
    );

    expect(retirement.queryByLabelText(/Custodian/i)).not.toBeInTheDocument();

    await act(async () => {
      benDeferred.resolve([]);
      await benDeferred.promise;
    });

    expect(onBenUpdated).not.toHaveBeenCalled();
  });
});
