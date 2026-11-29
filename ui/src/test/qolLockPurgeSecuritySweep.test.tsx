// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import fs from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { App } from "@/App";
import { AgendaScreen } from "@/components/AgendaScreen";
import { BenefitsScreen } from "@/components/BenefitsScreen";
import { ContextMenuProvider } from "@/components/ContextMenu";
import { EducationScreen } from "@/components/EducationScreen";
import { NeedsReviewScreen } from "@/components/NeedsReviewScreen";
import { SignupBonusPanel } from "@/components/SignupBonusPanel";
import { ToastProvider } from "@/components/ToastProvider";
import { I18nProvider } from "@/i18n/I18nProvider";
import type {
  AgendaViewDto,
  BenefitsRecordDto,
  PersonDto,
  SignupBonusViewDto,
} from "@/ipc/types";
import { createMockBackend, makeQaRow } from "./mockTransport";

const UI_SRC_DIR = path.resolve(__dirname, "..");

interface CssZIndexEntry {
  file: string;
  selector: string;
  zIndex: number;
  line: number;
}

/**
 * Extracts every `z-index: <integer>` declaration along with its enclosing CSS selector
 * from a stylesheet (stripping block comments first).
 */
function extractCssZIndexes(filePath: string): CssZIndexEntry[] {
  const raw = fs.readFileSync(filePath, "utf8");
  const stripped = raw.replace(/\/\*[\s\S]*?\*\//g, (match) =>
    match.replace(/[^\n]/g, " "),
  );
  const lines = stripped.split(/\r?\n/);
  const entries: CssZIndexEntry[] = [];
  const stack: string[] = [];
  let headerBuf = "";

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]!;
    const zMatch = line.match(/\bz-index\s*:\s*(-?\d+)/i);
    if (zMatch) {
      const selector = stack[stack.length - 1] ?? "";
      entries.push({
        file: path.basename(filePath),
        selector,
        zIndex: Number(zMatch[1]),
        line: i + 1,
      });
    }

    for (const ch of line) {
      if (ch === "{") {
        stack.push(headerBuf.trim().replace(/\s+/g, " "));
        headerBuf = "";
      } else if (ch === "}") {
        stack.pop();
        headerBuf = "";
      } else if (ch === ";") {
        headerBuf = "";
      } else {
        headerBuf += ch;
      }
    }
  }

  return entries;
}

/**
 * Extracts JSX opening tags `<ComponentName ...>` (handling multi-line props and
 * nested `{ ... }` expressions) from a TSX source file.
 */
function findJsxMounts(source: string, componentName: string): string[] {
  const mounts: string[] = [];
  const token = `<${componentName}`;
  let idx = 0;
  while (idx < source.length) {
    const start = source.indexOf(token, idx);
    if (start === -1) break;
    const nextChar = source[start + token.length] ?? "";
    if (!/[\s/>]/.test(nextChar)) {
      idx = start + token.length;
      continue;
    }
    let pos = start + token.length;
    let braceDepth = 0;
    let quote: '"' | "'" | null = null;
    while (pos < source.length) {
      const ch = source[pos]!;
      if (quote) {
        if (ch === "\\" && pos + 1 < source.length) {
          pos += 2;
          continue;
        }
        if (ch === quote) quote = null;
      } else if (ch === '"' || ch === "'") {
        quote = ch;
      } else if (ch === "{") {
        braceDepth += 1;
      } else if (ch === "}") {
        braceDepth = Math.max(0, braceDepth - 1);
      } else if (ch === ">" && braceDepth === 0) {
        mounts.push(source.slice(start, pos + 1));
        pos += 1;
        break;
      }
      pos += 1;
    }
    idx = pos;
  }
  return mounts;
}

describe("Lock-purge and privacy curtain security sweep", () => {
  it("guarantees .lock-curtain has strictly higher z-index than every non-curtain overlay in app.css and tokens.css", () => {
    const appCssPath = path.join(UI_SRC_DIR, "styles", "app.css");
    const tokensCssPath = path.join(UI_SRC_DIR, "styles", "tokens.css");
    const entries = [
      ...extractCssZIndexes(appCssPath),
      ...extractCssZIndexes(tokensCssPath),
    ];

    const screenLockCurtains = entries.filter(
      (e) => e.selector.includes(".lock-curtain") && e.zIndex < 9000,
    );
    expect(screenLockCurtains.length).toBeGreaterThanOrEqual(1);
    const lockCurtainZ = Math.min(...screenLockCurtains.map((e) => e.zIndex));
    expect(lockCurtainZ).toBeGreaterThanOrEqual(1000);

    const nonCurtainEntries = entries.filter(
      (e) => !e.selector.includes(".lock-curtain"),
    );
    expect(nonCurtainEntries.length).toBeGreaterThan(10);

    const violations = nonCurtainEntries.filter((e) => e.zIndex >= lockCurtainZ);
    expect(violations).toEqual([]);

    // Verify expected overlay stacking hierarchy below .lock-curtain
    const bySelector = (needle: string) =>
      nonCurtainEntries.find((e) => e.selector.includes(needle))?.zIndex;
    const contextMenuZ = bySelector(".context-menu");
    const toastStackZ = bySelector(".toast-stack");
    const modalBackdropZ = bySelector(".modal-backdrop");
    const drawerBackdropZ = bySelector(".drawer-backdrop");
    const searchPopoverZ = bySelector(".search-popover");

    expect(contextMenuZ).toBeDefined();
    expect(toastStackZ).toBeDefined();
    expect(modalBackdropZ).toBeDefined();
    expect(drawerBackdropZ).toBeDefined();
    expect(searchPopoverZ).toBeDefined();

    expect(lockCurtainZ).toBeGreaterThan(contextMenuZ!);
    expect(contextMenuZ!).toBeGreaterThan(toastStackZ!);
    expect(toastStackZ!).toBeGreaterThan(modalBackdropZ!);
    expect(modalBackdropZ!).toBeGreaterThan(drawerBackdropZ!);
    expect(drawerBackdropZ!).toBeGreaterThan(searchPopoverZ!);
  });

  it("ensures App.tsx passes lockEpoch to every mounted component that declares a lockEpoch prop", () => {
    const appSource = fs.readFileSync(path.join(UI_SRC_DIR, "App.tsx"), "utf8");
    const componentsDir = path.join(UI_SRC_DIR, "components");
    const componentFiles = fs
      .readdirSync(componentsDir)
      .filter((name) => name.endsWith(".tsx"));

    const componentsWithLockEpoch: string[] = [];
    for (const fileName of componentFiles) {
      const src = fs.readFileSync(path.join(componentsDir, fileName), "utf8");
      const propsMatches = src.matchAll(
        /export\s+interface\s+(\w+)Props\s*\{[\s\S]*?\}/g,
      );
      for (const m of propsMatches) {
        const compName = m[1]!;
        const body = m[0];
        if (/\blockEpoch\??\s*:/.test(body)) {
          componentsWithLockEpoch.push(compName);
        }
      }
    }

    expect(componentsWithLockEpoch.length).toBeGreaterThanOrEqual(15);

    const missingMounts: string[] = [];
    let verifiedMountCount = 0;
    for (const compName of componentsWithLockEpoch) {
      const mounts = findJsxMounts(appSource, compName);
      for (const mount of mounts) {
        verifiedMountCount += 1;
        if (!/\blockEpoch=\{/.test(mount)) {
          missingMounts.push(`${compName}: ${mount.slice(0, 120)}`);
        }
      }
    }

    expect(verifiedMountCount).toBeGreaterThanOrEqual(18);
    expect(missingMounts).toEqual([]);

    // Also verify every SignupBonusPanel mount across component files passes lockEpoch
    const subPanelMissing: string[] = [];
    let subPanelMounts = 0;
    for (const fileName of componentFiles) {
      const src = fs.readFileSync(path.join(componentsDir, fileName), "utf8");
      const mounts = findJsxMounts(src, "SignupBonusPanel");
      for (const mount of mounts) {
        subPanelMounts += 1;
        if (!/\blockEpoch=\{/.test(mount)) {
          subPanelMissing.push(`${fileName}: ${mount.slice(0, 120)}`);
        }
      }
    }
    expect(subPanelMounts).toBeGreaterThanOrEqual(4);
    expect(subPanelMissing).toEqual([]);
  });

  it("synchronously dismisses CommandPalette, ShortcutsModal, ContextMenu, RowDetailDrawer, and search on lock and blocks shortcuts while locked", async () => {
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-28",
      accounts: [
        makeQaRow({
          id: 1,
          name: "QA Checking",
          kind: "checking",
          bucket: "cash",
          balance_minor: "150000",
          converted_balance_minor: "150000",
          staleness: "stale",
        }),
        makeQaRow({
          id: 2,
          name: "QA Visa",
          kind: "credit_card",
          bucket: "credit_card",
          balance_minor: "25000",
          converted_balance_minor: "25000",
          staleness: "fresh",
        }),
      ],
    });

    render(<App client={backend.client} />);
    await screen.findByRole("heading", { name: "Needs review" });

    // 1. Open SearchBar query, RowDetailDrawer, ContextMenu, and CommandPalette
    const searchInput = document.querySelector<HTMLInputElement>(".topbar input");
    expect(searchInput).not.toBeNull();
    fireEvent.change(searchInput!, { target: { value: "QA Checking" } });
    expect(searchInput!.value).toBe("QA Checking");

    // Open RowDetailDrawer from the review card Details action
    const reviewCard = await screen.findByTestId("review-row-1");
    fireEvent.click(within(reviewCard).getByRole("button", { name: /Details/i }));
    expect(await screen.findByTestId("row-detail-drawer")).toBeInTheDocument();

    // Open ContextMenu
    fireEvent.contextMenu(document.body, { clientX: 100, clientY: 100 });
    expect(await screen.findByRole("menu")).toBeInTheDocument();

    // Trigger lock via Ctrl+Shift+L
    fireEvent.keyDown(window, { key: "L", ctrlKey: true, shiftKey: true });

    await waitFor(() => {
      expect(screen.getByTestId("lock-privacy-curtain")).toBeInTheDocument();
      expect(screen.queryByRole("menu")).not.toBeInTheDocument();
      expect(screen.queryByTestId("row-detail-drawer")).not.toBeInTheDocument();
      expect(screen.queryByTestId("command-palette")).not.toBeInTheDocument();
      expect(screen.queryByTestId("shortcuts-modal")).not.toBeInTheDocument();
      expect(screen.getByTestId("toast-stack").children.length).toBe(0);
    });

    // 2. Global shortcuts MUST be completely disabled while LockCurtain is active
    const maskBefore = backend.getSettings().mask_amounts ?? false;
    fireEvent.keyDown(window, { key: "?" });
    fireEvent.keyDown(window, { key: "/", ctrlKey: true });
    fireEvent.keyDown(window, { key: "j", ctrlKey: true });
    fireEvent.keyDown(window, { key: "P", ctrlKey: true, shiftKey: true });
    fireEvent.keyDown(window, { key: "M", ctrlKey: true, shiftKey: true });
    fireEvent.keyDown(window, { key: "b", ctrlKey: true });
    fireEvent.keyDown(window, { key: "1", altKey: true });
    fireEvent.keyDown(window, { key: "2", altKey: true });
    fireEvent.keyDown(window, { key: "k", ctrlKey: true });

    expect(screen.getByTestId("lock-privacy-curtain")).toBeInTheDocument();
    expect(screen.queryByTestId("command-palette")).not.toBeInTheDocument();
    expect(screen.queryByTestId("shortcuts-modal")).not.toBeInTheDocument();
    expect(backend.getSettings().mask_amounts ?? false).toBe(maskBefore);

    // 3. Proceed to UnlockScreen and verify shortcuts remain disabled while locked
    fireEvent.click(screen.getByRole("button", { name: /Enter passphrase to unlock/i }));
    await waitFor(() => {
      expect(screen.queryByTestId("lock-privacy-curtain")).not.toBeInTheDocument();
    });

    fireEvent.keyDown(window, { key: "?" });
    fireEvent.keyDown(window, { key: "j", ctrlKey: true });
    fireEvent.keyDown(window, { key: "M", ctrlKey: true, shiftKey: true });
    fireEvent.keyDown(window, { key: "1", altKey: true });

    expect(screen.queryByTestId("command-palette")).not.toBeInTheDocument();
    expect(screen.queryByTestId("shortcuts-modal")).not.toBeInTheDocument();
    expect(backend.getSettings().mask_amounts ?? false).toBe(maskBefore);
  });

  it("protects Education secret inputs, requires explicit account-number clearing, and purges pending edits on lock", async () => {
    const backend = createMockBackend({
      unlocked: true,
      accounts: [makeQaRow({ kind: "education", name: "qa-verify-education" })],
      secrets: { "retirement_education_detail:1:account_number": "qa-verify-stored" },
    });
    const { client } = backend;
    const people = await client.listPeople();
    await client.createEducationProfile({ person_id: 1, school_name: "qa-verify-school", portal_password: "qa-verify-stored" });
    const overview = await client.getEducationOverview();
    let view = await client.listRetirementAndEducation();
    const page = (lockEpoch: number, readOnly = false) => (
      <I18nProvider><ContextMenuProvider>
        <EducationScreen client={client} view={view} people={people} educationOverview={overview}
          lockEpoch={lockEpoch} readOnly={readOnly} reportingCurrency="USD" reportingScale={2}
          onDataUpdated={async () => { view = await client.listRetirementAndEducation(); }}
          onSelectRow={() => {}} onLockedError={() => {}} />
      </ContextMenuProvider></I18nProvider>
    );
    const { rerender } = render(page(1, true));
    const number = () => screen.getByLabelText(/Set or update account number/) as HTMLInputElement;
    const clear = () => screen.getByRole("checkbox", { name: /Clear stored account number/ });
    const save = () => screen.getByRole("button", { name: "Save details" });
    expect(number()).toHaveAttribute("autocomplete", "new-password");
    expect(number()).toHaveAttribute("data-password-input", "true");
    expect(number()).toBeDisabled();
    expect(clear()).toBeDisabled();
    expect(save()).toBeDisabled();
    rerender(page(1));
    fireEvent.change(number(), { target: { value: "qa-verify-draft" } });
    number().focus();
    number().select();
    fireEvent.contextMenu(number());
    expect(screen.getByTestId("ctx-item-edit-copy")).toBeDisabled();
    expect(screen.getByTestId("ctx-item-edit-cut")).toBeDisabled();
    fireEvent.keyDown(document, { key: "Escape" });
    rerender(page(2));
    expect(number()).toHaveValue("");
    fireEvent.click(clear());
    rerender(page(3));
    expect(clear()).not.toBeChecked();
    fireEvent.click(save());
    const requests = () => backend.calls.filter(c => c.command === "set_retirement_education_detail");
    await waitFor(() => expect(requests()).toHaveLength(1));
    expect(requests()[0]?.args?.req).toMatchObject({ account_number: null, clear_account_number: false });
    await waitFor(() => expect(screen.queryByRole("button", { name: "Save details" })).toBeNull());
    rerender(page(3));
    fireEvent.change(number(), { target: { value: "qa-verify-discard" } });
    fireEvent.click(clear());
    expect(number()).toHaveValue("");
    fireEvent.click(save());
    await waitFor(() => expect(requests()).toHaveLength(2));
    expect(requests()[1]?.args?.req).toMatchObject({ account_number: null, clear_account_number: true });

    fireEvent.click(screen.getByTestId("edu-tab-school"));
    fireEvent.click(screen.getByRole("button", { name: "Edit profile" }));
    const portal = screen.getByLabelText("Set or update portal password");
    fireEvent.change(portal, { target: { value: "qa-verify-portal-draft" } });
    rerender(page(4));
    expect(portal).toHaveValue("");
    expect(screen.getByLabelText("School / program name")).toHaveValue("");
    expect(within(screen.getByTestId("edu-profile-form")).queryByRole("checkbox")).toBeNull();
  });

  it("ignores an Education detail save that finishes after the lock epoch changes", async () => {
    const { client } = createMockBackend({
      unlocked: true,
      accounts: [makeQaRow({ kind: "education", name: "qa-verify-education" })],
    });
    const view = await client.listRetirementAndEducation();
    const people = await client.listPeople();
    let finishSave!: () => void;
    const pending = new Promise<void>((resolve) => { finishSave = resolve; });
    const saveDetail = client.setRetirementEducationDetail;
    vi.spyOn(client, "setRetirementEducationDetail").mockImplementationOnce(async (req) => {
      const result = await saveDetail(req);
      await pending;
      return result;
    });
    const refresh = vi.fn();
    const page = (lockEpoch: number) => (
      <I18nProvider><ContextMenuProvider>
        <EducationScreen client={client} view={view} people={people} lockEpoch={lockEpoch}
          reportingCurrency="USD" reportingScale={2} onDataUpdated={refresh}
          onSelectRow={() => {}} onLockedError={() => {}} />
      </ContextMenuProvider></I18nProvider>
    );
    const { rerender } = render(page(1));
    fireEvent.click(screen.getByRole("button", { name: "Save details" }));
    expect(screen.getByRole("button", { name: "Save details" })).toBeDisabled();
    rerender(page(2));
    const number = screen.getByLabelText(/Set or update account number/);
    fireEvent.change(number, { target: { value: "qa-verify-new-draft" } });
    await act(async () => { finishSave(); });
    expect(refresh).not.toHaveBeenCalled();
    expect(screen.getByLabelText(/Set or update account number/)).toHaveValue("qa-verify-new-draft");
  });

  it("resets NeedsReview bulk selection and drafts when lockEpoch increments", async () => {
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-28",
      accounts: [
        makeQaRow({
          id: 1,
          name: "QA Checking",
          kind: "checking",
          bucket: "cash",
          balance_minor: "100000",
          converted_balance_minor: "100000",
          staleness: "stale",
        }),
      ],
    });
    const reviewData = await backend.client.needsReview();

    const renderWithEpoch = (lockEpoch: number) => (
      <I18nProvider initialLocale="en">
        <ToastProvider>
          <ContextMenuProvider>
            <NeedsReviewScreen
              client={backend.client}
              data={reviewData}
              reportingCurrency="USD"
              reportingScale={2}
              viewMode="spreadsheet"
              lockEpoch={lockEpoch}
              onDataUpdated={async () => {}}
              onLockedError={() => {}}
              onSelectRow={() => {}}
            />
          </ContextMenuProvider>
        </ToastProvider>
      </I18nProvider>
    );

    const { rerender } = render(renderWithEpoch(1));
    const checkbox = screen.getByTestId("review-select-1") as HTMLInputElement;
    fireEvent.click(checkbox);
    expect(checkbox.checked).toBe(true);
    expect(screen.getByTestId("review-bulk-bar")).toBeInTheDocument();

    // Bump lockEpoch -> bulk selection resets immediately
    rerender(renderWithEpoch(2));
    expect((screen.getByTestId("review-select-1") as HTMLInputElement).checked).toBe(false);
    expect(screen.queryByTestId("review-bulk-bar")).not.toBeInTheDocument();
  });

  it("resets SignupBonusPanel filter and modal state when lockEpoch increments", () => {
    const backend = createMockBackend({ unlocked: true, today: "2026-11-28" });
    const account = makeQaRow({
      id: 10,
      name: "QA Sapphire",
      kind: "credit_card",
      bucket: "credit_card",
    });
    const bonuses: SignupBonusViewDto[] = [
      {
        id: 101,
        account_id: 10,
        account_name: "QA Sapphire",
        account_kind: "credit_card",
        account_currency: "USD",
        title: "QA Active Bonus",
        status: "active",
        started_on: "2026-10-01",
        window_days: 90,
        deadline_on: "2026-12-30",
        effective_deadline_on: "2026-12-30",
        days_remaining: 32,
        reward_kind: "points",
        reward_cash_minor: null,
        reward_currency: null,
        reward_points: "60000",
        reward_unit: "points",
        reward_text: null,
        notes: null,
        requirements: [],
        all_requirements_met: false,
        earliest_open_deadline: null,
        version: 1,
      },
      {
        id: 102,
        account_id: 10,
        account_name: "QA Sapphire",
        account_kind: "credit_card",
        account_currency: "USD",
        title: "QA Posted Bonus",
        status: "posted",
        started_on: "2026-01-01",
        window_days: 90,
        deadline_on: "2026-04-01",
        effective_deadline_on: "2026-04-01",
        days_remaining: null,
        reward_kind: "cash",
        reward_cash_minor: "50000",
        reward_currency: "USD",
        reward_points: null,
        reward_unit: null,
        reward_text: null,
        notes: null,
        requirements: [],
        all_requirements_met: true,
        earliest_open_deadline: null,
        version: 1,
      },
    ];

    const renderWithEpoch = (lockEpoch: number) => (
      <I18nProvider initialLocale="en">
        <SignupBonusPanel
          client={backend.client}
          account={account}
          bonuses={bonuses}
          today="2026-11-28"
          lockEpoch={lockEpoch}
          onDataUpdated={async () => {}}
          onLockedError={() => {}}
        />
      </I18nProvider>
    );

    const { rerender } = render(renderWithEpoch(1));
    const filterBar = screen.getByTestId("sub-status-filter");
    fireEvent.click(within(filterBar).getByTestId("sub-filter-active"));
    expect(screen.getByText("QA Active Bonus")).toBeInTheDocument();
    expect(screen.queryByText("QA Posted Bonus")).not.toBeInTheDocument();

    // Bump lockEpoch -> filter resets back to All
    rerender(renderWithEpoch(2));
    expect(screen.getByText("QA Active Bonus")).toBeInTheDocument();
    expect(screen.getByText("QA Posted Bonus")).toBeInTheDocument();
  });

  it("resets BenefitsScreen and AgendaScreen filters when lockEpoch increments", () => {
    const backend = createMockBackend({ unlocked: true, today: "2026-11-28" });
    const people: PersonDto[] = [
      { id: 1, preferred_name: "QA Alice", legal_name: "QA Alice", kind: "adult", color: "#2563eb", archived: false },
      { id: 2, preferred_name: "QA Bob", legal_name: "QA Bob", kind: "adult", color: "#16a34a", archived: false },
    ];
    const benefits: BenefitsRecordDto[] = [
      { id: 1, person_id: 1, person_name: "QA Alice", program_name: "QA Dental", login_url: null, login_username: null, notes: null, version: 1 },
      { id: 2, person_id: 2, person_name: "QA Bob", program_name: "QA Vision", login_url: null, login_username: null, notes: null, version: 1 },
    ];

    const renderBenefits = (lockEpoch: number) => (
      <I18nProvider initialLocale="en">
        <ContextMenuProvider>
          <BenefitsScreen
            client={backend.client}
            benefits={benefits}
            people={people}
            viewMode="boxes"
            lockEpoch={lockEpoch}
            onDataUpdated={async () => {}}
            onLockedError={() => {}}
          />
        </ContextMenuProvider>
      </I18nProvider>
    );

    const { rerender: rerenderBenefits, unmount: unmountBenefits } = render(renderBenefits(1));
    fireEvent.click(screen.getByRole("button", { name: /QA Alice/i }));
    expect(screen.getByText("QA Dental")).toBeInTheDocument();
    expect(screen.queryByText("QA Vision")).not.toBeInTheDocument();

    rerenderBenefits(renderBenefits(2));
    expect(screen.getByText("QA Dental")).toBeInTheDocument();
    expect(screen.getByText("QA Vision")).toBeInTheDocument();
    unmountBenefits();

    const agendaView: AgendaViewDto = {
      as_of: "2026-11-28",
      settings: {
        document_expiry_days: 180,
        policy_renewal_days: 45,
        warranty_days: 60,
        warranty_miles: 1000,
        promo_rate_days: 45,
        signup_bonus_days: 45,
        annual_fee_days: 45,
        tax_installment_days: 21,
        rate_lock_days: 60,
        manual_premium_days: 21,
        notifications_enabled: true,
        version: 1,
      },
      items: [
        {
          item_key: "annual_fee:1",
          kind: "annual_fee",
          title: "QA Card Due",
          subtitle: null,
          source_table: "account",
          source_id: 1,
          person_id: 1,
          person_name: "QA Alice",
          owner_ids: [1],
          due_on: "2026-12-01",
          days_remaining: 3,
          remaining_miles: null,
          mileage_cap: null,
          current_odometer_miles: null,
          percent_used_bps: null,
          amount_minor: "12000",
          currency: "USD",
          overdue: false,
        },
        {
          item_key: "tax_installment:2",
          kind: "tax_installment",
          title: "QA Tax Q4",
          subtitle: null,
          source_table: "tax_installment",
          source_id: 2,
          person_id: 2,
          person_name: "QA Bob",
          owner_ids: [2],
          due_on: "2027-01-15",
          days_remaining: 48,
          remaining_miles: null,
          mileage_cap: null,
          current_odometer_miles: null,
          percent_used_bps: null,
          amount_minor: "50000",
          currency: "USD",
          overdue: false,
        },
      ],
    };

    const renderAgenda = (lockEpoch: number) => (
      <I18nProvider initialLocale="en">
        <ContextMenuProvider>
          <AgendaScreen
            client={backend.client}
            view={agendaView}
            people={people}
            lastNotificationSync={null}
            onNotificationSynced={() => {}}
            viewMode="boxes"
            lockEpoch={lockEpoch}
            reportingCurrency="USD"
            reportingScale={2}
            onDataUpdated={async () => {}}
            onLockedError={() => {}}
          />
        </ContextMenuProvider>
      </I18nProvider>
    );

    const { rerender: rerenderAgenda } = render(renderAgenda(1));
    fireEvent.click(screen.getByTestId("ag-horizon-7d"));
    expect(screen.getByText("QA Card Due")).toBeInTheDocument();
    expect(screen.queryByText("QA Tax Q4")).not.toBeInTheDocument();

    rerenderAgenda(renderAgenda(2));
    expect(screen.getByText("QA Card Due")).toBeInTheDocument();
    expect(screen.getByText("QA Tax Q4")).toBeInTheDocument();
  });
});
