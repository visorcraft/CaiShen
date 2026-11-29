// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import {
  BenefitsScreen,
  computeBenefitsCountsByPerson,
  computeBenefitsKpiMetrics,
  filterBenefitsRecords,
} from "@/components/BenefitsScreen";
import { ContextMenuProvider } from "@/components/ContextMenu";
import { ToastProvider } from "@/components/ToastProvider";
import { I18nProvider } from "@/i18n/I18nProvider";
import type { CaiShenClient } from "@/ipc/client";
import type { BenefitsRecordDto, PersonDto, ViewMode } from "@/ipc/types";

const QA_PEOPLE: PersonDto[] = [
  {
    id: 1,
    preferred_name: "qa-verify-adult-1",
    legal_name: "qa-verify-adult-1",
    kind: "adult",
    color: "#2563eb",
    archived: false,
  },
  {
    id: 2,
    preferred_name: "qa-verify-adult-2",
    legal_name: "qa-verify-adult-2",
    kind: "adult",
    color: "#16a34a",
    archived: false,
  },
  {
    id: 3,
    preferred_name: "qa-verify-child-1",
    legal_name: "qa-verify-child-1",
    kind: "minor",
    color: "#d97706",
    archived: false,
  },
];

const QA_BENEFITS: BenefitsRecordDto[] = [
  {
    id: 10,
    person_id: 1,
    person_name: "qa-verify-adult-1",
    program_name: "Social Security",
    login_url: "https://ssa.example.com/portal",
    login_username: "qa-ssa-user",
    notes: "Primary retirement benefit",
    version: 1,
  },
  {
    id: 11,
    person_id: 1,
    person_name: "qa-verify-adult-1",
    program_name: "Employer Dental",
    login_url: "https://dental.example.com",
    login_username: null,
    notes: "Annual checkup coverage",
    version: 1,
  },
  {
    id: 12,
    person_id: 2,
    person_name: "qa-verify-adult-2",
    program_name: "Medicare Part B",
    login_url: null,
    login_username: "qa-medicare-user",
    notes: "Enrolled at 65",
    version: 1,
  },
];

function mockClipboardWrite() {
  const writeText = vi.fn(async () => {});
  Object.defineProperty(navigator, "clipboard", {
    value: { writeText },
    configurable: true,
    writable: true,
  });
  return writeText;
}

function makeStubClient() {
  const revealSecret = vi.fn(async () => ({ value: "NEVER-CALLED" }));
  const copySecret = vi.fn(async () => ({ clears_in_seconds: 30 }));
  const client = {
    revealSecret,
    copySecret,
    openExternalUrl: vi.fn(async () => {}),
    createBenefitsRecord: vi.fn(),
    updateBenefitsRecord: vi.fn(),
    deleteBenefitsRecord: vi.fn(),
  } as unknown as CaiShenClient;
  return { client, revealSecret, copySecret };
}

function renderBenefits(opts?: {
  benefits?: BenefitsRecordDto[];
  people?: PersonDto[];
  viewMode?: ViewMode;
  lockEpoch?: number;
  client?: CaiShenClient;
}) {
  const { client } = makeStubClient();
  const actualClient = opts?.client ?? client;
  const viewMode = opts?.viewMode ?? "boxes";
  const lockEpoch = opts?.lockEpoch ?? 0;
  const benefits = opts?.benefits ?? QA_BENEFITS;
  const people = opts?.people ?? QA_PEOPLE;

  const ui = (override?: { viewMode?: ViewMode; lockEpoch?: number; benefits?: BenefitsRecordDto[] }) => (
    <I18nProvider initialLocale="en">
      <ToastProvider>
        <ContextMenuProvider>
          <BenefitsScreen
            client={actualClient}
            benefits={override?.benefits ?? benefits}
            people={people}
            viewMode={override?.viewMode ?? viewMode}
            lockEpoch={override?.lockEpoch ?? lockEpoch}
            onDataUpdated={async () => {}}
            onLockedError={() => {}}
          />
        </ContextMenuProvider>
      </ToastProvider>
    </I18nProvider>
  );

  const rendered = render(ui());
  return {
    ...rendered,
    rerenderWith: (override: { viewMode?: ViewMode; lockEpoch?: number; benefits?: BenefitsRecordDto[] }) =>
      rendered.rerender(ui(override)),
  };
}

describe("BenefitsScreen pure helpers", () => {
  it("computes KPI metrics accurately across mixed portal URL and username coverage", () => {
    const metrics = computeBenefitsKpiMetrics(QA_BENEFITS);
    expect(metrics.totalBenefits).toBe(3);
    expect(metrics.coveredPeopleCount).toBe(2);
    expect(metrics.withPortalUrlCount).toBe(2);
    expect(metrics.missingPortalUrlCount).toBe(1);
    expect(metrics.withUsernameCount).toBe(2);
    expect(metrics.loginReadyCount).toBe(1);
  });

  it("handles empty benefit lists in KPI and person-count helpers", () => {
    const metrics = computeBenefitsKpiMetrics([]);
    expect(metrics).toEqual({
      totalBenefits: 0,
      coveredPeopleCount: 0,
      withPortalUrlCount: 0,
      missingPortalUrlCount: 0,
      withUsernameCount: 0,
      loginReadyCount: 0,
    });
    expect(computeBenefitsCountsByPerson([]).size).toBe(0);
  });

  it("computes per-person counts and filters by person + query across program, username, URL, and notes", () => {
    const counts = computeBenefitsCountsByPerson(QA_BENEFITS);
    expect(counts.get(1)).toBe(2);
    expect(counts.get(2)).toBe(1);
    expect(counts.get(3)).toBeUndefined();

    expect(filterBenefitsRecords(QA_BENEFITS, 1, "").map((b) => b.id)).toEqual([10, 11]);
    expect(filterBenefitsRecords(QA_BENEFITS, null, "medicare").map((b) => b.id)).toEqual([12]);
    expect(filterBenefitsRecords(QA_BENEFITS, null, "dental.example.com").map((b) => b.id)).toEqual([
      11,
    ]);
    expect(filterBenefitsRecords(QA_BENEFITS, 1, "checkup").map((b) => b.id)).toEqual([11]);
    expect(filterBenefitsRecords(QA_BENEFITS, 2, "dental")).toEqual([]);
  });
});

describe("BenefitsScreen QoL overhaul", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("renders KPI strip, PersonFilterBar live counts, synced quick search across Boxes & Spreadsheet, and Clear filters recovery", () => {
    const { rerenderWith } = renderBenefits({ viewMode: "boxes" });

    // KPI strip reflects all 3 records
    expect(screen.getByTestId("benefits-kpi-total-value")).toHaveTextContent("3");
    expect(screen.getByTestId("benefits-kpi-people-value")).toHaveTextContent("2");
    expect(screen.getByTestId("benefits-kpi-portals-value")).toHaveTextContent("2");
    expect(screen.getByTestId("benefits-kpi-login-ready-value")).toHaveTextContent("1");

    // PersonFilterBar shows zero-IPC live counts
    const filterBar = screen.getByTestId("benefits-person-filter");
    expect(within(filterBar).getByTestId("person-chip-count-all")).toHaveTextContent("3");
    expect(within(filterBar).getByTestId("person-chip-count-1")).toHaveTextContent("2");
    expect(within(filterBar).getByTestId("person-chip-count-2")).toHaveTextContent("1");
    expect(within(filterBar).getByTestId("person-chip-count-3")).toHaveTextContent("0");

    // Filter by person 1 -> 2 rows visible, KPIs update live
    fireEvent.click(within(filterBar).getByRole("button", { name: /qa-verify-adult-1/i }));
    expect(screen.getByTestId("benefit-row-10")).toBeInTheDocument();
    expect(screen.getByTestId("benefit-row-11")).toBeInTheDocument();
    expect(screen.queryByTestId("benefit-row-12")).not.toBeInTheDocument();
    expect(screen.getByTestId("benefits-kpi-total-value")).toHaveTextContent("2");
    expect(screen.getByTestId("benefits-kpi-people-value")).toHaveTextContent("1");

    // Quick search further narrows to Dental
    const searchInput = screen.getByTestId("benefits-search");
    expect(searchInput).toHaveAttribute("data-screen-filter-input", "true");
    fireEvent.change(searchInput, { target: { value: "Dental" } });
    expect(screen.queryByTestId("benefit-row-10")).not.toBeInTheDocument();
    expect(screen.getByTestId("benefit-row-11")).toBeInTheDocument();

    // Switching to Spreadsheet keeps both person filter and quick search in sync!
    rerenderWith({ viewMode: "spreadsheet" });
    expect(screen.getByTestId("benefits-spreadsheet")).toBeInTheDocument();
    expect(screen.getByTestId("benefit-row-11")).toBeInTheDocument();
    expect(screen.queryByTestId("benefit-row-10")).not.toBeInTheDocument();
    expect(screen.queryByTestId("benefit-row-12")).not.toBeInTheDocument();

    // Non-matching query shows Clear filters recovery button
    expect(screen.queryByTestId("benefits-search")).toBeNull();
    const sheetSearch = screen.getByTestId("benefits-sheet-toolbar-search");
    expect(Array.from(document.querySelectorAll('input[data-screen-filter-input="true"]'))).toEqual([sheetSearch]);
    expect(sheetSearch).toHaveValue("Dental");
    fireEvent.change(sheetSearch, {
      target: { value: "nonexistent-program" },
    });
    const clearBtn = screen.getByTestId("benefits-clear-filters");
    expect(screen.getByTestId("benefits-sheet-toolbar-search")).toBe(sheetSearch);
    fireEvent.click(clearBtn);
    expect(screen.getByTestId("benefit-row-10")).toBeInTheDocument();
    expect(screen.getByTestId("benefit-row-11")).toBeInTheDocument();
    expect(screen.getByTestId("benefit-row-12")).toBeInTheDocument();

    // Escape clears quick search input
    fireEvent.change(sheetSearch, { target: { value: "Medicare" } });
    expect(screen.queryByTestId("benefit-row-10")).not.toBeInTheDocument();
    fireEvent.keyDown(sheetSearch, { key: "Escape" });
    expect(sheetSearch).toHaveValue("");
    expect(screen.getByTestId("benefit-row-10")).toBeInTheDocument();
  });

  it.each(["smooth", "auto"] as const)("focuses the populated program on each Edit with %s scrolling", (behavior) => {
    const scroll = vi.fn();
    const originalScroll = HTMLElement.prototype.scrollIntoView;
    const originalMotion = document.documentElement.dataset.motion;
    try {
      HTMLElement.prototype.scrollIntoView = scroll;
      document.documentElement.dataset.motion = behavior === "auto" ? "reduced" : "full";
      renderBenefits();
      const toggle = screen.getByTestId("benefits-form-toggle");
      expect(toggle).toHaveAttribute("aria-expanded", "false");
      for (const benefit of QA_BENEFITS.slice(0, 2)) {
        const edit = within(screen.getByTestId(`benefit-row-${benefit.id}`)).getByRole("button", { name: "Edit" });
        edit.focus();
        fireEvent.click(edit);
        const program = screen.getByLabelText("Program name");
        expect(toggle).toHaveAttribute("aria-expanded", "true");
        expect(program).toHaveFocus();
        expect(program).toHaveValue(benefit.program_name);
        expect(screen.getByLabelText("Notes (optional)")).toHaveValue(benefit.notes);
        expect(scroll).toHaveBeenLastCalledWith({ behavior, block: "nearest" });
        expect(scroll.mock.contexts.at(-1)).toBe(program.closest("form"));
      }
      expect(scroll).toHaveBeenCalledTimes(2);
    } finally {
      if (originalScroll) HTMLElement.prototype.scrollIntoView = originalScroll;
      else Reflect.deleteProperty(HTMLElement.prototype, "scrollIntoView");
      if (originalMotion === undefined) delete document.documentElement.dataset.motion;
      else document.documentElement.dataset.motion = originalMotion;
    }
  });

  it.each([
    ["ctrlKey", "Program name"], ["ctrlKey", "Notes (optional)"],
    ["metaKey", "Program name"], ["metaKey", "Notes (optional)"],
  ])("submits once with %s+Enter from %s", async (modifier, label) => {
    const { client } = makeStubClient();
    vi.mocked(client.updateBenefitsRecord).mockResolvedValue(QA_BENEFITS[0]!);
    renderBenefits({ client });
    fireEvent.click(within(screen.getByTestId("benefit-row-10")).getByRole("button", { name: "Edit" }));
    const field = screen.getByLabelText(label);
    field.focus();
    expect(fireEvent.keyDown(field, { key: "Enter", [modifier]: true })).toBe(false);
    expect(client.updateBenefitsRecord).toHaveBeenCalledTimes(1);
    fireEvent.submit(field.closest("form")!);
    await waitFor(() => expect(screen.getByTestId("benefits-form-toggle")).toHaveAttribute("aria-expanded", "false"));
    expect(client.updateBenefitsRecord).toHaveBeenCalledTimes(1);
  });

  it("cancels editing only on Escape inside the form and restores toggle focus", () => {
    const { client } = makeStubClient();
    renderBenefits({ client });
    fireEvent.click(within(screen.getByTestId("benefit-row-10")).getByRole("button", { name: "Edit" }));
    const toggle = screen.getByTestId("benefits-form-toggle");
    const program = screen.getByLabelText("Program name");
    fireEvent.change(program, { target: { value: "qa-verify-draft" } });
    fireEvent.keyDown(screen.getByTestId("benefits-search"), { key: "Escape" });
    fireEvent.keyDown(toggle, { key: "Escape" });
    expect(program).toHaveValue("qa-verify-draft");
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    fireEvent.keyDown(program, { key: "Escape" });
    expect(toggle).toHaveFocus();
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(toggle);
    expect(screen.getByLabelText("Program name")).toHaveValue("");
    expect(client.updateBenefitsRecord).not.toHaveBeenCalled();
    expect(client.createBenefitsRecord).not.toHaveBeenCalled();
  });

  it("copies non-secret username and portal URL via 1-click pills with toast feedback and never invokes secret IPCs", async () => {
    const writeText = mockClipboardWrite();
    const { client, revealSecret, copySecret } = makeStubClient();
    const { rerenderWith } = renderBenefits({ viewMode: "boxes", client });

    // Boxes view: copy username
    fireEvent.click(screen.getByTestId("benefit-copy-username-10"));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith("qa-ssa-user"));
    expect(await screen.findByText(/Copied username for Social Security/i)).toBeInTheDocument();

    // Boxes view: copy portal URL
    fireEvent.click(screen.getByTestId("benefit-copy-url-10"));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith("https://ssa.example.com/portal"));
    expect(await screen.findByText(/Copied portal URL for Social Security/i)).toBeInTheDocument();

    // Spreadsheet view: copy username pill + copy URL action button
    rerenderWith({ viewMode: "spreadsheet" });
    fireEvent.click(screen.getByTestId("benefit-sheet-copy-username-12"));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith("qa-medicare-user"));

    fireEvent.click(screen.getByTestId("benefit-sheet-copy-url-11"));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith("https://dental.example.com"));

    // Encrypted secret IPCs are never called for non-secret copy pills
    expect(revealSecret).not.toHaveBeenCalled();
    expect(copySecret).not.toHaveBeenCalled();
  });

  it("collapses Add Benefit form when populated, expands when empty or editing, collapses on Escape, and resets synchronously on lockEpoch", () => {
    // 1. Populated -> collapsed by default
    const { rerenderWith, unmount } = renderBenefits({ benefits: QA_BENEFITS, lockEpoch: 1 });
    const toggle = screen.getByTestId("benefits-form-toggle");
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByLabelText("Program name")).not.toBeInTheDocument();

    // Expand via toggle button
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    const programInput = screen.getByLabelText("Program name");
    fireEvent.change(programInput, { target: { value: "Draft Benefit" } });

    // Escape collapses the form
    fireEvent.keyDown(programInput, { key: "Escape" });
    expect(screen.getByTestId("benefits-form-toggle")).toHaveAttribute("aria-expanded", "false");

    // Re-expand and apply a search filter, then increment lockEpoch -> synchronous reset
    fireEvent.click(screen.getByTestId("benefits-form-toggle"));
    fireEvent.change(screen.getByLabelText("Program name"), { target: { value: "Sensitive Draft" } });
    fireEvent.change(screen.getByTestId("benefits-search"), { target: { value: "Medicare" } });
    expect(screen.queryByTestId("benefit-row-10")).not.toBeInTheDocument();

    rerenderWith({ lockEpoch: 2 });
    expect(screen.getByTestId("benefits-form-toggle")).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByLabelText("Program name")).not.toBeInTheDocument();
    expect(screen.getByTestId("benefits-search")).toHaveValue("");
    expect(screen.getByTestId("benefit-row-10")).toBeInTheDocument();
    unmount();

    // 2. Empty benefits list -> expanded by default
    renderBenefits({ benefits: [], lockEpoch: 1 });
    expect(screen.getByTestId("benefits-form-toggle")).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByLabelText("Program name")).toBeInTheDocument();
  });
});
