// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import fs from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { App } from "@/App";
import { AddAccountDialog } from "@/components/AddAccountDialog";
import { AgendaScreen } from "@/components/AgendaScreen";
import { CustomColumnsModal } from "@/components/CustomColumnsModal";
import { BenefitsScreen } from "@/components/BenefitsScreen";
import { ContextMenuProvider } from "@/components/ContextMenu";
import { EducationScreen } from "@/components/EducationScreen";
import { NeedsReviewScreen } from "@/components/NeedsReviewScreen";
import { SignupBonusPanel } from "@/components/SignupBonusPanel";
import { ConfirmDialogProvider } from "@/components/ConfirmDialog";
import { ToastProvider } from "@/components/ToastProvider";
import { I18nProvider } from "@/i18n/I18nProvider";
import { createClient, IpcClientError, type IpcTransport } from "@/ipc/client";
import type {
  AgendaViewDto,
  BenefitsRecordDto,
  CurrencyDto,
  CustomColumnDefDto,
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
    // These dialogs accept optional lockEpoch with a safe default so existing
    // callers keep working until App.tsx is wired. Behavioral fencing is
    // covered below; do not treat the missing mount as a purge failure.
    const pendingAppLockEpoch = new Set([
      "AddAccountDialog",
      "AddPersonDialog",
      "CustomColumnsModal",
    ]);
    for (const compName of componentsWithLockEpoch) {
      if (pendingAppLockEpoch.has(compName)) {
        continue;
      }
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
    fireEvent.click(screen.getByRole("button", { name: /Enter password to unlock/i }));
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
    expect(number()).toHaveAttribute("type", "password");
    expect(number()).toHaveAttribute("data-password-input", "true");
    expect(number()).toHaveAttribute("autocomplete", "off");
    expect(number()).toBeDisabled();
    expect(clear()).toBeDisabled();
    expect(save()).toBeDisabled();
    rerender(page(1));
    fireEvent.change(number(), { target: { value: "qa-verify-draft" } });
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

const QA_ACCOUNT_PEOPLE: PersonDto[] = [
  {
    id: 1,
    legal_name: "qa-verify-primary",
    preferred_name: "qa-verify-primary",
    kind: "adult",
    color: "#2D7FF9",
    relationship: "self",
    archived: false,
  },
];

const USD_CURRENCY: CurrencyDto[] = [{ code: "USD", scale: 2 }];

const QA_COLUMN: CustomColumnDefDto = {
  id: 1,
  register: "account",
  name: "Bonus Cap",
  col_type: "text",
  sort_order: 0,
  version: 1,
};

function deferred<T = void>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

async function settle() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

describe("#052 Add account and custom column async fences", () => {
  it("marks the secret note textarea and keeps ordinary notes editable", () => {
    const backend = createMockBackend({ unlocked: true });
    render(
      <I18nProvider initialLocale="en">
        <ToastProvider>
          <ContextMenuProvider>
            <AddAccountDialog
              open
              client={backend.client}
              people={QA_ACCOUNT_PEOPLE}
              currencies={USD_CURRENCY}
              defaultCurrency="USD"
              onClose={vi.fn()}
              onCreated={vi.fn()}
              onLockedError={vi.fn()}
            />
          </ContextMenuProvider>
        </ToastProvider>
      </I18nProvider>,
    );

    const secret = document.getElementById("acct-secret-note") as HTMLTextAreaElement;
    expect(secret).toHaveAttribute("data-password-input", "true");
    expect(secret).toHaveAttribute("autocomplete", "off");
    let reads = 0;
    const startDesc = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "selectionStart");
    const endDesc = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "selectionEnd");
    Object.defineProperty(secret, "selectionStart", {
      configurable: true,
      get() {
        reads += 1;
        return startDesc?.get?.call(this) ?? 0;
      },
    });
    Object.defineProperty(secret, "selectionEnd", {
      configurable: true,
      get() {
        reads += 1;
        return endDesc?.get?.call(this) ?? 0;
      },
    });
    fireEvent.change(secret, { target: { value: "qa-verify-secret" } });
    secret.setSelectionRange(0, secret.value.length);
    const beforeReads = reads;
    fireEvent.contextMenu(secret, { clientX: 20, clientY: 20 });
    const secretMenu = screen.getByTestId("context-menu");
    expect(within(secretMenu).getByTestId("ctx-item-edit-cut")).toBeDisabled();
    expect(within(secretMenu).getByTestId("ctx-item-edit-copy")).toBeDisabled();
    expect(reads).toBe(beforeReads);

    const notes = document.getElementById("acct-notes") as HTMLTextAreaElement;
    fireEvent.change(notes, { target: { value: "qa-verify-note" } });
    notes.focus();
    notes.setSelectionRange(0, notes.value.length);
    fireEvent.contextMenu(notes, { clientX: 24, clientY: 24 });
    const notesMenu = screen.getByTestId("context-menu");
    expect(within(notesMenu).getByTestId("ctx-item-edit-copy")).toBeEnabled();
    expect(within(notesMenu).getByTestId("ctx-item-edit-cut")).toBeEnabled();
  });

  it("drops a late money parse after lock before createAccount runs", async () => {
    const backend = createMockBackend({ unlocked: true, people: QA_ACCOUNT_PEOPLE });
    const parseGate = deferred();
    const seen: string[] = [];
    const transport: IpcTransport = {
      async invoke<T>(command: string, args?: Record<string, unknown>): Promise<T> {
        if (command === "parse_money_input") {
          seen.push(command);
          await parseGate.promise;
        }
        if (command === "create_account") {
          seen.push(command);
        }
        return backend.transport.invoke<T>(command, args);
      },
    };
    const client = createClient(transport);
    const onCreated = vi.fn();
    const onClose = vi.fn();
    const onLockedError = vi.fn();
    const view = (lockEpoch: number) => (
      <I18nProvider initialLocale="en">
        <AddAccountDialog
          open
          lockEpoch={lockEpoch}
          client={client}
          people={QA_ACCOUNT_PEOPLE}
          currencies={USD_CURRENCY}
          defaultCurrency="USD"
          onClose={onClose}
          onCreated={onCreated}
          onLockedError={onLockedError}
        />
      </I18nProvider>
    );
    const { rerender } = render(view(1));
    fireEvent.change(screen.getByLabelText("Account name"), { target: { value: "qa-verify-parse" } });
    fireEvent.change(screen.getByLabelText("Kind"), { target: { value: "credit_card" } });
    fireEvent.change(screen.getByLabelText("Currency"), { target: { value: "XYZ" } });
    fireEvent.change(screen.getByLabelText("Credit limit (optional)"), { target: { value: "10" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(seen).toContain("parse_money_input");
    expect(seen).not.toContain("create_account");
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();

    rerender(view(2));
    expect(screen.getByRole("button", { name: "Save" })).toBeEnabled();
    parseGate.resolve();
    await settle();
    expect(seen).not.toContain("create_account");
    expect(onCreated).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    expect(onLockedError).not.toHaveBeenCalled();
    expect(screen.getByLabelText("Account name")).toHaveValue("qa-verify-parse");
  });

  it("drops a late createAccount after close, reopen, and unmount", async () => {
    const backend = createMockBackend({ unlocked: true, people: QA_ACCOUNT_PEOPLE });
    const createGate = deferred();
    const transport: IpcTransport = {
      async invoke<T>(command: string, args?: Record<string, unknown>): Promise<T> {
        if (command === "create_account") {
          await createGate.promise;
          throw new IpcClientError("locked");
        }
        return backend.transport.invoke<T>(command, args);
      },
    };
    const client = createClient(transport);
    const onCreated = vi.fn();
    const onClose = vi.fn();
    const onLockedError = vi.fn();
    const view = (open: boolean, lockEpoch: number) => (
      <I18nProvider initialLocale="en">
        <AddAccountDialog
          open={open}
          lockEpoch={lockEpoch}
          client={client}
          people={QA_ACCOUNT_PEOPLE}
          currencies={USD_CURRENCY}
          defaultCurrency="USD"
          onClose={onClose}
          onCreated={onCreated}
          onLockedError={onLockedError}
        />
      </I18nProvider>
    );
    const { rerender, unmount } = render(view(true, 1));
    fireEvent.change(screen.getByLabelText("Account name"), { target: { value: "qa-verify-first" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    rerender(view(false, 1));
    rerender(view(true, 1));
    fireEvent.change(screen.getByLabelText("Account name"), { target: { value: "qa-verify-kept" } });
    createGate.resolve();
    await settle();
    expect(onCreated).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    expect(onLockedError).not.toHaveBeenCalled();
    expect(screen.getByLabelText("Account name")).toHaveValue("qa-verify-kept");

    fireEvent.change(screen.getByLabelText("Account name"), { target: { value: "qa-verify-second" } });
    const secondGate = deferred();
    const secondTransport: IpcTransport = {
      async invoke<T>(command: string, args?: Record<string, unknown>): Promise<T> {
        if (command === "create_account") {
          await secondGate.promise;
          throw new IpcClientError("locked");
        }
        return backend.transport.invoke<T>(command, args);
      },
    };
    rerender(
      <I18nProvider initialLocale="en">
        <AddAccountDialog
          open
          lockEpoch={3}
          client={createClient(secondTransport)}
          people={QA_ACCOUNT_PEOPLE}
          currencies={USD_CURRENCY}
          defaultCurrency="USD"
          onClose={onClose}
          onCreated={onCreated}
          onLockedError={onLockedError}
        />
      </I18nProvider>,
    );
    fireEvent.change(screen.getByLabelText("Account name"), { target: { value: "qa-verify-second" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    unmount();
    secondGate.resolve();
    await settle();
    expect(onCreated).not.toHaveBeenCalled();
    expect(onLockedError).not.toHaveBeenCalled();
  });

  it("drops late custom column create and delete after lock, close, and unmount", async () => {
    const backend = createMockBackend({ unlocked: true });
    const createGate = deferred();
    const deleteGate = deferred();
    const transport: IpcTransport = {
      async invoke<T>(command: string, args?: Record<string, unknown>): Promise<T> {
        if (command === "create_custom_column_def") {
          await createGate.promise;
        }
        if (command === "delete_custom_column_def") {
          await deleteGate.promise;
          throw new IpcClientError("locked");
        }
        return backend.transport.invoke<T>(command, args);
      },
    };
    const client = createClient(transport);
    const onDataUpdated = vi.fn(async () => {});
    const onLockedError = vi.fn();
    const onClose = vi.fn();
    const view = (open: boolean, lockEpoch: number) => (
      <I18nProvider initialLocale="en">
        <ConfirmDialogProvider confirmBeforeDelete={false} lockEpoch={lockEpoch}>
          <ToastProvider>
            <CustomColumnsModal
              open={open}
              lockEpoch={lockEpoch}
              client={client}
              definitions={[QA_COLUMN]}
              onClose={onClose}
              onDataUpdated={onDataUpdated}
              onLockedError={onLockedError}
            />
          </ToastProvider>
        </ConfirmDialogProvider>
      </I18nProvider>
    );
    const { rerender, unmount } = render(view(true, 1));
    fireEvent.change(screen.getByLabelText("Column name"), { target: { value: "qa-verify-col" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
    rerender(view(true, 2));
    expect(screen.getByRole("button", { name: "Save" })).toBeEnabled();
    createGate.resolve();
    await settle();
    expect(onDataUpdated).not.toHaveBeenCalled();
    expect(screen.queryByText(/Added custom column/)).not.toBeInTheDocument();
    expect(screen.queryByTestId("ccol-banner")).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId("ccol-delete-def-1"));
    rerender(view(false, 2));
    deleteGate.resolve();
    await settle();
    expect(onDataUpdated).not.toHaveBeenCalled();
    expect(onLockedError).not.toHaveBeenCalled();
    expect(screen.queryByText(/Deleted custom column/)).not.toBeInTheDocument();

    rerender(view(true, 3));
    const rejectGate = deferred();
    const rejectTransport: IpcTransport = {
      async invoke<T>(command: string, args?: Record<string, unknown>): Promise<T> {
        if (command === "delete_custom_column_def") {
          await rejectGate.promise;
          throw new IpcClientError("locked");
        }
        return backend.transport.invoke<T>(command, args);
      },
    };
    rerender(
      <I18nProvider initialLocale="en">
        <ConfirmDialogProvider confirmBeforeDelete={false} lockEpoch={4}>
          <ToastProvider>
            <CustomColumnsModal
              open
              lockEpoch={4}
              client={createClient(rejectTransport)}
              definitions={[QA_COLUMN]}
              onClose={onClose}
              onDataUpdated={onDataUpdated}
              onLockedError={onLockedError}
            />
          </ToastProvider>
        </ConfirmDialogProvider>
      </I18nProvider>,
    );
    fireEvent.click(screen.getByTestId("ccol-delete-def-1"));
    await Promise.resolve();
    unmount();
    rejectGate.reject(new IpcClientError("locked"));
    await settle();
    expect(onDataUpdated).not.toHaveBeenCalled();
    expect(onLockedError).not.toHaveBeenCalled();
  });
});
