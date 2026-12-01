import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { EducationScreen } from "@/components/EducationScreen";
import { SearchBar } from "@/components/SearchBar";
import { ConfirmDialogProvider } from "@/components/ConfirmDialog";
import { ContextMenuProvider } from "@/components/ContextMenu";
import { I18nProvider, useI18n } from "@/i18n/I18nProvider";
import { localizeFieldName, localizeSearchTableName } from "@/i18n/fieldLabels";
import { SEARCH_TABLE_TO_SCREEN, type ActiveScreen } from "@/hooks/appDefaults";
import { selectGlobalPerson } from "./globalPersonFilterHelpers";
import { App } from "@/App";
import { createClient, type IpcTransport } from "@/ipc/client";
import type { SearchHitDto } from "@/ipc/types";
import { createMockBackend, makeQaRow } from "./mockTransport";

describe("Wave B: Sign-Up Bonuses, First-Class Account Notes, School/Courses & Academic Funding, Agenda Navigation, and MCP Blade", () => {
  it("supports Credit Card inline account notes + Sign-Up Bonus create/progress/auto-met/mark-posted/delete", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({ unlocked: true, today: "2026-11-26" });

    render(<App client={backend.client} />);
    await screen.findByRole("heading", { name: "Needs review" });

    // Navigate to Credit cards
    await user.click(screen.getByRole("button", { name: /^Credit cards/i }));
    await screen.findByTestId("cards-list");

    const cardRow = screen.getByTestId("card-row-2");

    // 1. First-class inline Credit Card Notes
    const editNotes = () => within(cardRow).getByRole("button", { name: "Edit notes" });
    expect(within(cardRow).queryByTestId("account-notes-input-2")).not.toBeInTheDocument();
    expect(within(cardRow).queryByRole("button", { name: "Save notes" })).not.toBeInTheDocument();
    await user.click(editNotes());
    await user.type(within(cardRow).getByTestId("account-notes-input-2"), "qa-verify-unsaved");
    await user.keyboard("{Escape}");
    expect(editNotes()).toHaveFocus();
    expect(within(cardRow).queryByTestId("account-notes-input-2")).not.toBeInTheDocument();
    await user.click(editNotes());
    await user.click(within(cardRow).getByRole("button", { name: "Cancel" }));
    expect(within(cardRow).queryByTestId("account-notes-input-2")).not.toBeInTheDocument();
    await user.click(editNotes());
    const notesInput = within(cardRow).getByTestId("account-notes-input-2");
    expect(notesInput).not.toHaveValue(expect.stringContaining("qa-verify-unsaved"));
    await user.clear(notesInput);
    await user.type(notesInput, "Call for retention offer every December");
    await user.click(within(cardRow).getByTestId("account-notes-save-2"));

    await waitFor(() => {
      expect(within(cardRow).getByTestId("card-notes-snippet-2")).toHaveTextContent(
        /Call for retention offer every December/i,
      );
    });
    expect(backend.calls.some((c) => c.command === "update_account_notes")).toBe(true);
    expect(within(cardRow).queryByTestId("account-notes-input-2")).not.toBeInTheDocument();

    // 2. Add Credit Card Sign-Up Bonus via Points preset
    await user.click(within(cardRow).getByTestId("sub-add-btn-2"));
    const modal = await screen.findByTestId("sub-modal-2");
    await user.click(within(modal).getByTestId("sub-preset-card-points"));
    const titleInput = within(modal).getByLabelText("Bonus title");
    await user.clear(titleInput);
    await user.type(titleInput, "Sapphire Welcome 75k");
    await user.click(within(modal).getByTestId("sub-modal-submit-btn"));

    await waitFor(() => {
      expect(screen.queryByTestId("sub-modal-2")).not.toBeInTheDocument();
    });

    const bonusCard = await within(cardRow).findByTestId("sub-bonus-card-1");
    expect(bonusCard).toHaveTextContent("Sapphire Welcome 75k");
    expect(within(bonusCard).getByTestId("sub-bonus-status-1")).toHaveTextContent("Active");
    expect(within(bonusCard).getByTestId("sub-bonus-reward-1")).toHaveTextContent("75,000 points");
    expect(within(bonusCard).getByTestId("sub-bonus-deadline-1")).toBeInTheDocument();

    // 3. Update spend requirement to 100% -> auto-transitions Active -> Met
    const amountInput = within(bonusCard).getByTestId("sub-req-amount-input-1");
    await user.clear(amountInput);
    await user.type(amountInput, "4000");
    await user.click(within(bonusCard).getByTestId("sub-req-save-1"));

    await waitFor(() => {
      expect(within(bonusCard).getByTestId("sub-req-pct-1")).toHaveTextContent("100%");
      expect(within(bonusCard).getByTestId("sub-bonus-status-1")).toHaveTextContent("Met");
      expect(within(bonusCard).getByTestId("sub-bonus-all-met-1")).toBeInTheDocument();
    });

    // 4. Mark posted
    await user.click(within(bonusCard).getByTestId("sub-mark-posted-1"));
    await waitFor(() => {
      expect(within(bonusCard).getByTestId("sub-bonus-status-1")).toHaveTextContent("Posted");
    });

    // 5. Delete bonus -> confirm in themed ConfirmDialog
    await user.click(within(bonusCard).getByTestId("sub-delete-btn-1"));
    await user.click(await screen.findByTestId("confirm-dialog-confirm"));
    await waitFor(() => {
      expect(within(cardRow).queryByTestId("sub-bonus-card-1")).not.toBeInTheDocument();
    });
  });

  it("supports composable Bank multi-requirement Sign-Up Bonus (+1 increment + direct deposit -> auto-Met) and Cash inline notes", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({ unlocked: true, today: "2026-11-26" });

    render(<App client={backend.client} />);
    await screen.findByRole("heading", { name: "Needs review" });

    await user.click(screen.getByRole("button", { name: /^Bank accounts/i }));

    const cashRow = await screen.findByTestId("cash-row-1");

    // Inline Cash account notes (collapsible, matching Credit cards / Investments / Retirement / Education)
    await user.click(within(cashRow).getByRole("button", { name: /Edit notes|Add notes/i }));
    const cashNotesInput = within(cashRow).getByTestId("account-notes-input-1");
    await user.clear(cashNotesInput);
    await user.type(cashNotesInput, "Keep $1,500 min balance to waive monthly fee");
    await user.click(within(cashRow).getByTestId("account-notes-save-1"));
    await waitFor(() => {
      expect(within(cashRow).getByTestId("cash-notes-snippet-1")).toHaveTextContent(
        /Keep \$1,500 min balance/i,
      );
    });

    // Composable Bank multi-requirement preset: 20 debit uses in 60d AND $5,000 DD in 90d -> $500
    await user.click(within(cashRow).getByTestId("sub-add-btn-1"));
    const modal = await screen.findByTestId("sub-modal-1");
    await user.click(within(modal).getByTestId("sub-preset-bank-multi"));
    expect(within(modal).getByTestId("sub-modal-req-0")).toBeInTheDocument();
    expect(within(modal).getByTestId("sub-modal-req-1")).toBeInTheDocument();
    await user.click(within(modal).getByTestId("sub-modal-submit-btn"));

    const bonusCard = await within(cashRow).findByTestId("sub-bonus-card-1");
    expect(within(bonusCard).getByTestId("sub-bonus-reward-1")).toHaveTextContent("$500.00");
    expect(within(bonusCard).getByTestId("sub-req-count-summary-1")).toHaveTextContent(
      /0 \/ 20 debit uses/i,
    );
    expect(within(bonusCard).getByTestId("sub-req-amount-summary-2")).toHaveTextContent(
      /\$0\.00 \/ \$5,000\.00/,
    );

    // Quick +1 button increments debit card count to 1 / 20 (5%)
    await user.click(within(bonusCard).getByTestId("sub-req-inc-1"));
    await waitFor(() => {
      expect(within(bonusCard).getByTestId("sub-req-count-summary-1")).toHaveTextContent(
        /1 \/ 20 debit uses/i,
      );
      expect(within(bonusCard).getByTestId("sub-req-pct-1")).toHaveTextContent("5%");
    });

    // Finish first requirement (20 / 20) -> bonus stays Active until 2nd requirement also met
    const countInput = within(bonusCard).getByTestId("sub-req-count-input-1");
    await user.clear(countInput);
    await user.type(countInput, "20");
    await user.click(within(bonusCard).getByTestId("sub-req-save-1"));
    await waitFor(() => {
      expect(within(bonusCard).getByTestId("sub-req-pct-1")).toHaveTextContent("100%");
    });
    expect(within(bonusCard).getByTestId("sub-bonus-status-1")).toHaveTextContent("Active");

    // Finish second requirement ($5,000 direct deposit) -> bonus auto-transitions to Met!
    const ddInput = within(bonusCard).getByTestId("sub-req-amount-input-2");
    await user.clear(ddInput);
    await user.type(ddInput, "5000");
    await user.click(within(bonusCard).getByTestId("sub-req-save-2"));
    await waitFor(() => {
      expect(within(bonusCard).getByTestId("sub-req-pct-2")).toHaveTextContent("100%");
      expect(within(bonusCard).getByTestId("sub-bonus-status-1")).toHaveTextContent("Met");
      expect(within(bonusCard).getByTestId("sub-bonus-all-met-1")).toBeInTheDocument();
    });
  });

  it("supports Brokerage & Retirement Sign-Up Bonuses, Brokerage Notes, and Agenda click-through navigation", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-26",
      accounts: [
        makeQaRow({
          id: 1,
          name: "Checking Main",
          kind: "checking",
          bucket: "cash",
          balance_minor: "500000",
          converted_balance_minor: "500000",
          last_checked: "2026-11-20",
          staleness: "fresh",
        }),
        makeQaRow({
          id: 10,
          name: "Fidelity Brokerage",
          kind: "brokerage",
          bucket: "invested",
          balance_minor: "5000000",
          converted_balance_minor: "5000000",
          last_checked: "2026-11-20",
          staleness: "fresh",
          notes: "Initial brokerage note",
        }),
        makeQaRow({
          id: 11,
          name: "Employer 401k",
          kind: "retirement",
          subtype: "401k",
          bucket: "retirement",
          balance_minor: "8000000",
          converted_balance_minor: "8000000",
          last_checked: "2026-11-20",
          staleness: "fresh",
        }),
      ],
    });

    render(<App client={backend.client} />);
    await screen.findByRole("heading", { name: "Needs review" });

    // 1. Investments: Brokerage inline notes + Brokerage deposit & hold SUB
    await user.click(screen.getByRole("button", { name: /^Investments/i }));
    const invCard = await screen.findByTestId("inv-row-10");
    await user.click(within(invCard).getByRole("button", { name: "Edit notes" }));
    const invNotes = within(invCard).getByTestId("account-notes-input-10");
    await user.clear(invNotes);
    await user.type(invNotes, "Eligible for ACAT fee reimbursement");
    await user.click(within(invCard).getByTestId("account-notes-save-10"));
    await waitFor(() => {
      expect(within(invCard).getByTestId("inv-notes-snippet-10")).toHaveTextContent(
        /ACAT fee reimbursement/i,
      );
    });

    await user.click(within(invCard).getByTestId("sub-add-btn-10"));
    const invModal = await screen.findByTestId("sub-modal-10");
    await user.click(within(invModal).getByTestId("sub-preset-brokerage"));
    // Set explicit deadline within Agenda's 45-day signup_bonus_days lead window
    const deadlineInput = within(invModal).getByLabelText("Explicit deadline (optional)");
    await user.type(deadlineInput, "2026-12-20");
    await user.click(within(invModal).getByTestId("sub-modal-submit-btn"));
    await within(invCard).findByTestId("sub-bonus-card-1");

    // 2. Retirement: Retirement SUB using composable + Add requirement button
    await user.click(screen.getByRole("button", { name: /^Retirement/i }));
    const retCard = await screen.findByTestId("ret-row-11");
    await user.click(within(retCard).getByTestId("sub-add-btn-11"));
    const retModal = await screen.findByTestId("sub-modal-11");
    await user.type(within(retModal).getByLabelText("Bonus title"), "IRA Transfer Match");
    await user.type(within(retModal).getByLabelText("Explicit deadline (optional)"), "2026-12-25");
    await user.click(within(retModal).getByTestId("sub-modal-add-req-btn"));
    expect(within(retModal).getByTestId("sub-modal-req-1")).toBeInTheDocument();
    await user.click(within(retModal).getByTestId("sub-modal-submit-btn"));
    await within(retCard).findByTestId("sub-bonus-card-2");

    // 3. Reminders renders both requirement-level and bonus-level signup_bonus_deadline items with click-through navigation!
    await user.click(screen.getByRole("button", { name: /^Reminders/i }));
    const agItemBrokerage = await screen.findByTestId("ag-item-signup_bonus_requirement:1");
    expect(agItemBrokerage).toHaveTextContent("Fidelity Brokerage funding bonus");
    expect(
      within(agItemBrokerage).getByTestId("ag-kind-signup_bonus_requirement:1"),
    ).toHaveTextContent("Sign-up bonus deadline");

    const agItemRet = screen.getByTestId("ag-item-signup_bonus_requirement:4");
    expect(agItemRet).toHaveTextContent("IRA Transfer Match");

    // Clicking Open on brokerage SUB requirement navigates to Investments & quotes
    await user.click(within(agItemBrokerage).getByTestId("ag-open-signup_bonus_requirement:1"));
    expect(await screen.findByTestId("inv-row-10")).toBeInTheDocument();

    // Go back to Reminders -> clicking Open on retirement SUB navigates to Retirement & benefits
    await user.click(screen.getByRole("button", { name: /^Reminders/i }));
    const agRetAgain = await screen.findByTestId("ag-item-signup_bonus_requirement:4");
    await user.click(within(agRetAgain).getByTestId("ag-open-signup_bonus_requirement:4"));
    expect(await screen.findByTestId("ret-row-11")).toBeInTheDocument();
  });

  it("preserves Education portal password whitespace and distinguishes omitted, cleared, and empty input", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({ unlocked: true });
    render(<App client={backend.client} />);
    await user.click(await screen.findByRole("button", { name: /^Education/i }));
    await user.click(await screen.findByTestId("edu-tab-school"));
    const form = within(screen.getByTestId("edu-profile-form"));
    const password = form.getByLabelText("Set or update portal password");
    expect(password).toHaveAttribute("autocomplete", "new-password");
    expect(password).toHaveAttribute("data-password-input", "true");
    const submit = () => user.click(form.getByTestId("edu-profile-submit-btn"));
    const edit = () => user.click(within(screen.getByTestId("edu-profile-row-1")).getByRole("button", { name: "Edit profile" }));
    const reveal = () => backend.client.revealSecret({ entity: "education_profile", id: 1, field: "portal_password" });
    const lastArgs = (command: string) => backend.calls.filter((c) => c.command === command).at(-1)?.args;
    const padded = "  TopSecret #99  ";
    await user.type(form.getByLabelText("School / program name"), "qa-verify-school");
    await user.type(password, padded);
    await submit();
    expect(lastArgs("create_education_profile")?.input).toHaveProperty("portal_password", padded);
    await user.click(await screen.findByTestId("reveal-edu-profile-pw-1"));
    await waitFor(() => expect(screen.getByTestId("edu-profile-pw-1").textContent).toBe(padded));
    await edit();
    await submit();
    expect(lastArgs("update_education_profile")?.patch).not.toHaveProperty("portal_password");
    expect(await reveal()).toEqual({ value: padded });
    await edit();
    await user.click(form.getByRole("checkbox"));
    await user.type(password, "   ");
    expect(form.getByRole("checkbox")).not.toBeChecked();
    await submit();
    expect(lastArgs("update_education_profile")?.patch).toHaveProperty("portal_password", "   ");
    expect(await reveal()).toEqual({ value: "   " });
    await edit();
    await user.click(form.getByRole("checkbox"));
    await submit();
    expect(lastArgs("update_education_profile")?.patch).toHaveProperty("portal_password", null);
    expect(await reveal()).toEqual({ value: null });
    await user.type(form.getByLabelText("School / program name"), "qa-verify-empty");
    await submit();
    expect(lastArgs("create_education_profile")?.input).toHaveProperty("portal_password", null);
  });

  it.each([true, false])("gates Education delete actions with confirmBeforeDelete=%s", async (confirmBeforeDelete) => {
    const backend = createMockBackend({ unlocked: true });
    const { client } = backend;
    await client.createEducationProfile({ person_id: 1, school_name: "qa-verify-school" });
    for (const course_name of ["qa-verify-card", "qa-verify-menu", "qa-verify-sheet"]) {
      await client.createEducationCourse({ person_id: 1, course_name });
    }
    await client.createEducationFunding({ person_id: 1, title: "qa-verify-award", kind: "grant",
      recorded_on: "2026-11-26", amount_minor: "100", currency_code: "USD" });
    const props = { client, view: await client.listRetirementAndEducation(), people: await client.listPeople(),
      educationOverview: await client.getEducationOverview(), lockEpoch: 1, reportingCurrency: "USD",
      reportingScale: 2, onDataUpdated: vi.fn().mockResolvedValue(undefined), onLockedError: vi.fn(),
      onSelectRow: vi.fn(), confirmBeforeDelete };
    const page = (readOnly: boolean, viewMode: "boxes" | "spreadsheet" = "boxes") => (
      <I18nProvider>
        <ConfirmDialogProvider confirmBeforeDelete={confirmBeforeDelete}>
          <ContextMenuProvider>
            <EducationScreen {...props} viewMode={viewMode} readOnly={readOnly} />
          </ContextMenuProvider>
        </ConfirmDialogProvider>
      </I18nProvider>
    );
    const { rerender } = render(page(true, "boxes"));
    fireEvent.click(screen.getByTestId("edu-tab-school"));
    for (const kind of ["profile", "course", "funding"]) {
      const row = within(screen.getByTestId(`edu-${kind}-row-1`));
      expect(row.getByRole("button", { name: "Delete" })).toBeDisabled();
      fireEvent.click(row.getByRole("button", { name: /Edit/i }));
      expect(screen.getByTestId(`edu-${kind}-submit-btn`)).toBeDisabled();
      fireEvent.submit(screen.getByTestId(`edu-${kind}-form`));
    }
    fireEvent.contextMenu(screen.getByTestId("edu-course-row-2"));
    expect(screen.getByTestId("ctx-item-delete")).toBeDisabled();
    rerender(page(true, "spreadsheet"));
    // Courses are not duplicated as Boxes cards in Spreadsheet mode
    expect(screen.queryByTestId("edu-course-row-1")).toBeNull();
    fireEvent.contextMenu(screen.getByTestId("edu-course-sheet-row-3"));
    expect(screen.queryByTestId("ctx-item-delete")).toBeNull();
    expect(backend.calls.filter(c => /^(update|delete)_education_/.test(c.command))).toHaveLength(0);
    expect(screen.queryByTestId("confirm-dialog")).not.toBeInTheDocument();
    const boxesCases = [
      ["profile", "edu-profile-row-1", false],
      ["course", "edu-course-row-1", false],
      ["funding", "edu-funding-row-1", false],
      ["course", "edu-course-row-2", true],
    ] as const;
    const runCase = async (kind: string, rowId: string, menu: boolean) => {
      const row = screen.getByTestId(rowId);
      const remove = () => {
        if (menu) {
          fireEvent.contextMenu(row);
          fireEvent.click(screen.getByTestId("ctx-item-delete"));
        } else {
          fireEvent.click(within(row).getByRole("button", { name: "Delete" }));
        }
      };
      const calls = () => backend.calls.filter(c => c.command === `delete_education_${kind}`);
      const before = calls().length;
      if (confirmBeforeDelete) {
        remove();
        expect(await screen.findByTestId("confirm-dialog")).toBeInTheDocument();
        fireEvent.click(screen.getByTestId("confirm-dialog-cancel"));
        await waitFor(() => expect(screen.queryByTestId("confirm-dialog")).not.toBeInTheDocument());
        expect(calls()).toHaveLength(before);
        remove();
        expect(await screen.findByTestId("confirm-dialog")).toBeInTheDocument();
        fireEvent.click(screen.getByTestId("confirm-dialog-confirm"));
      } else {
        remove();
        expect(screen.queryByTestId("confirm-dialog")).not.toBeInTheDocument();
      }
      await waitFor(() => expect(calls()).toHaveLength(before + 1));
    };
    rerender(page(false, "boxes"));
    for (const [kind, rowId, menu] of boxesCases) {
      await runCase(kind, rowId, menu);
    }
    rerender(page(false, "spreadsheet"));
    await runCase("course", "edu-course-sheet-row-3", true);
  });

  it("supports School/Courses & Academic Funding with encrypted portal password reveal + purge on lock", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({ unlocked: true, today: "2026-11-26" });

    render(<App client={backend.client} />);
    await screen.findByRole("heading", { name: "Needs review" });

    // Navigate to Education -> School & courses tab
    await user.click(screen.getByRole("button", { name: /^Education/i }));
    await user.click(await screen.findByTestId("edu-tab-school"));
    const eduSection = await screen.findByTestId("education-courses-section");

    // 1. Add Academic Profile with encrypted portal password
    const profileForm = within(eduSection).getByTestId("edu-profile-form");
    await user.type(within(profileForm).getByLabelText("School / program name"), "Riverdale STEM Academy");
    await user.type(within(profileForm).getByLabelText("Student ID"), "STU-2026");
    await user.type(within(profileForm).getByLabelText("Current grade / year"), "Grade 10");
    await user.type(within(profileForm).getByLabelText("Portal URL"), "https://portal.riverdale.edu");
    await user.type(within(profileForm).getByLabelText("Portal username"), "student1");
    await user.type(
      within(profileForm).getByLabelText("Set or update portal password"),
      "TopSecretPortal#99",
    );
    await user.type(
      within(profileForm).getByLabelText("Grade-year schedule notes"),
      "Fall + Spring AP STEM track",
    );
    await user.click(within(profileForm).getByTestId("edu-profile-submit-btn"));

    const profileRow = await within(eduSection).findByTestId("edu-profile-row-1");
    expect(profileRow).toHaveTextContent("Riverdale STEM Academy");
    expect(profileRow).toHaveTextContent("STU-2026");

    // Portal password is masked by default and reveals via reveal_secret("education_profile", 1, "portal_password")
    expect(within(profileRow).getByTestId("edu-profile-pw-1")).not.toHaveTextContent(
      "TopSecretPortal#99",
    );
    await user.click(within(profileRow).getByTestId("reveal-edu-profile-pw-1"));
    await waitFor(() => {
      expect(within(profileRow).getByTestId("edu-profile-pw-1")).toHaveTextContent(
        "TopSecretPortal#99",
      );
    });
    expect(
      backend.calls.some(
        (c) =>
          c.command === "reveal_secret" &&
          (c.args?.req as { entity?: string; field?: string } | undefined)?.entity ===
            "education_profile" &&
          (c.args?.req as { field?: string } | undefined)?.field === "portal_password",
      ),
    ).toBe(true);

    // 2. Add 2 courses across 2 people and test quick status + filters + summary counts
    const courseForm = within(eduSection).getByTestId("edu-course-form");
    await user.type(within(courseForm).getByLabelText("Course name"), "AP Calculus AB");
    await user.type(within(courseForm).getByLabelText("Grade / term"), "Grade 10 Fall");
    await user.type(within(courseForm).getByLabelText("Subject"), "Math");
    await user.selectOptions(within(courseForm).getByLabelText("Status"), "planned");
    await user.type(within(courseForm).getByLabelText("Credits"), "1.0");
    await user.click(within(courseForm).getByTestId("edu-course-submit-btn"));

    const courseRow1 = await within(eduSection).findByTestId("edu-course-row-1");
    // Credits scale is 10_000 = 1.0 credit (NOT 100!)
    expect(
      backend.calls.some(
        (c) =>
          c.command === "create_education_course" &&
          (c.args?.input as { credits_bps?: number } | undefined)?.credits_bps === 10000,
      ),
    ).toBe(true);
    expect(within(courseRow1).getByTestId("edu-course-credits-1")).toHaveTextContent("1 Credits");

    // Editing course pre-fills "1" and saving "0.5" sends credits_bps: 5000 and renders "0.5 Credits"
    await user.click(within(courseRow1).getByRole("button", { name: "Edit course" }));
    const creditsInput = within(courseForm).getByLabelText("Credits");
    expect(creditsInput).toHaveValue("1");
    await user.clear(creditsInput);
    await user.type(creditsInput, "0.5");
    await user.click(within(courseForm).getByTestId("edu-course-submit-btn"));
    await waitFor(() => {
      expect(within(eduSection).getByTestId("edu-course-credits-1")).toHaveTextContent(
        "0.5 Credits",
      );
    });
    expect(
      backend.calls.some(
        (c) =>
          c.command === "update_education_course" &&
          (c.args?.patch as { credits_bps?: number } | undefined)?.credits_bps === 5000,
      ),
    ).toBe(true);

    // Second course for person 2 (In progress)
    await user.selectOptions(within(courseForm).getByLabelText("Student"), "2");
    await user.type(within(courseForm).getByLabelText("Course name"), "World History");
    await user.type(within(courseForm).getByLabelText("Subject"), "History");
    await user.selectOptions(within(courseForm).getByLabelText("Status"), "in_progress");
    await user.click(within(courseForm).getByTestId("edu-course-submit-btn"));

    await within(eduSection).findByTestId("edu-course-row-2");
    expect(within(eduSection).getByTestId("edu-metric-planned")).toHaveTextContent("1");
    expect(within(eduSection).getByTestId("edu-metric-in-progress")).toHaveTextContent("1");
    expect(within(eduSection).getByTestId("edu-metric-completed")).toHaveTextContent("0");

    // Quick-status transition: AP Calculus AB -> Completed
    await user.selectOptions(within(eduSection).getByTestId("edu-course-quick-status-1"), "completed");
    await waitFor(() => {
      expect(within(eduSection).getByTestId("edu-metric-completed")).toHaveTextContent("1");
      expect(within(eduSection).getByTestId("edu-metric-planned")).toHaveTextContent("0");
    });

    // Person filter chip narrows summary + rows to person 1
    await selectGlobalPerson(user, 1);
    expect(within(eduSection).getByTestId("edu-course-row-1")).toBeInTheDocument();
    expect(within(eduSection).queryByTestId("edu-course-row-2")).not.toBeInTheDocument();
    expect(within(eduSection).getByTestId("edu-metric-completed")).toHaveTextContent("1");
    expect(within(eduSection).getByTestId("edu-metric-in-progress")).toHaveTextContent("0");
    await user.click(screen.getByTestId("global-person-filter-clear"));

    // 3. Add Scholarships, 529 Withdrawal, and Out-of-Pocket funding -> verify exact currency totals
    const fundForm = within(eduSection).getByTestId("edu-funding-form");
    await user.selectOptions(within(fundForm).getByLabelText("Funding kind"), "scholarship");
    await user.type(within(fundForm).getByLabelText("Title"), "STEM Merit Award");
    await user.type(within(fundForm).getByLabelText("Amount"), "2500");
    await user.click(within(fundForm).getByTestId("edu-funding-submit-btn"));
    await within(eduSection).findByTestId("edu-funding-row-1");

    await user.selectOptions(within(fundForm).getByLabelText("Funding kind"), "withdrawal_529");
    await user.type(within(fundForm).getByLabelText("Title"), "Fall Tuition 529 Pull");
    await user.type(within(fundForm).getByLabelText("Amount"), "4000");
    await user.click(within(fundForm).getByTestId("edu-funding-submit-btn"));
    await within(eduSection).findByTestId("edu-funding-row-2");

    await user.selectOptions(within(fundForm).getByLabelText("Funding kind"), "out_of_pocket");
    await user.type(within(fundForm).getByLabelText("Title"), "Lab Textbooks");
    await user.type(within(fundForm).getByLabelText("Amount"), "650");
    await user.click(within(fundForm).getByTestId("edu-funding-submit-btn"));
    await within(eduSection).findByTestId("edu-funding-row-3");

    expect(within(eduSection).getByTestId("edu-metric-scholarships")).toHaveTextContent("$2,500.00");
    expect(within(eduSection).getByTestId("edu-metric-529")).toHaveTextContent("$4,000.00");
    expect(within(eduSection).getByTestId("edu-metric-out-of-pocket")).toHaveTextContent("$650.00");

    // 4. Locking the book wipes revealed education portal password from DOM/memory
    await user.click(screen.getByRole("button", { name: "Lock book" }));
    await screen.findByTestId("lock-privacy-curtain");
    expect(screen.queryByText("TopSecretPortal#99")).not.toBeInTheDocument();
  });

  it("supports Contributions per-tax-year custom 401(k) limit shortcut and Thai MCP blade", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-26",
      accounts: [
        makeQaRow({
          id: 20,
          name: "Acme 401k",
          kind: "retirement",
          subtype: "401k",
          bucket: "retirement",
          balance_minor: "5000000",
          converted_balance_minor: "5000000",
          owner_ids: [1],
          owner_names: ["qa-verify-adult-1"],
        }),
      ],
    });

    const { unmount } = render(<App client={backend.client} />);
    await screen.findByRole("heading", { name: "Needs review" });

    // Contributions -> Edit limit shortcut on 401(k) room jumps to Annual limits pre-filled
    await user.click(screen.getByRole("button", { name: /^Contributions/i }));
    const editLimitBtn = await screen.findByTestId("ctr-room-edit-limit-1-3");
    await user.click(editLimitBtn);

    const limitForm = await screen.findByTestId("ctr-limit-form");
    const limitAmt = within(limitForm).getByLabelText("Annual limit amount");
    await user.clear(limitAmt);
    await user.type(limitAmt, "24000");
    await user.click(within(limitForm).getByRole("button", { name: /Save limit/i }));

    await waitFor(() => {
      expect(backend.calls.some((c) => c.command === "upsert_contribution_limit")).toBe(true);
    });
    unmount();

    // Thai locale smoke check on Settings -> AI & MCP blade
    const thBackend = createMockBackend({
      unlocked: true,
      today: "2026-11-26",
      settings: { language: "th" },
    });
    render(<App client={thBackend.client} />);
    await screen.findByRole("heading", { name: "รายการที่ต้องตรวจสอบ" });

    await user.click(screen.getByTestId("topbar-settings-btn"));
    await user.click(await screen.findByTestId("settings-blade-ai-mcp"));
    const mcpPanel = await screen.findByTestId("settings-panel-ai-mcp");
    expect(within(mcpPanel).getByTestId("mcp-tool-count")).toHaveTextContent("38");
    expect(within(mcpPanel).getByTestId("mcp-resource-template-count")).toHaveTextContent("12");
    expect(within(mcpPanel).getByTestId("mcp-prompt-count")).toHaveTextContent("12");
    expect(within(mcpPanel).getByTestId("mcp-oauth-discovery-url")).toHaveTextContent(
      "/.well-known/oauth-protected-resource",
    );
  });

  it("preserves custom requirement completed, deadline_on, and notes when editing a sign-up bonus", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({ unlocked: true, today: "2026-11-26" });

    // Seed a bonus with a completed target-less custom requirement carrying explicit deadline_on + notes
    await backend.client.createSignupBonus({
      account_id: 2,
      title: "Original Promo Bonus",
      status: "met",
      started_on: "2026-11-01",
      window_days: 90,
      reward_kind: "cash",
      reward_cash_minor: "25000",
      reward_currency: "USD",
      requirements: [
        {
          kind: "custom",
          label: "Enroll in paperless e-statements",
          deadline_on: "2026-12-31",
          completed: true,
          notes: "Verified via secure message",
        },
      ],
    });

    render(<App client={backend.client} />);
    await screen.findByRole("heading", { name: "Needs review" });

    await user.click(screen.getByRole("button", { name: /^Credit cards/i }));
    const cardRow = await screen.findByTestId("card-row-2");
    const bonusCard = await within(cardRow).findByTestId("sub-bonus-card-1");
    expect(within(bonusCard).getByTestId("sub-req-complete-1")).toBeChecked();

    // Edit bonus title via modal without touching the requirement
    await user.click(within(bonusCard).getByTestId("sub-edit-btn-1"));
    const modal = await screen.findByTestId("sub-modal-2");
    const titleInput = within(modal).getByLabelText("Bonus title");
    await user.clear(titleInput);
    await user.type(titleInput, "Updated Promo Bonus");
    await user.click(within(modal).getByTestId("sub-modal-submit-btn"));

    await waitFor(() => {
      expect(screen.queryByTestId("sub-modal-2")).not.toBeInTheDocument();
      expect(within(cardRow).getByTestId("sub-bonus-card-1")).toHaveTextContent(
        "Updated Promo Bonus",
      );
    });

    // Completed state, explicit deadline_on, and notes MUST remain preserved!
    expect(within(cardRow).getByTestId("sub-req-complete-1")).toBeChecked();
    expect(within(cardRow).getByTestId("sub-bonus-status-1")).toHaveTextContent("Met");
    expect(within(cardRow).getByTestId("sub-bonus-all-met-1")).toBeInTheDocument();

    const refreshed = await backend.client.getSignupBonus(1);
    expect(refreshed.requirements).toHaveLength(1);
    expect(refreshed.requirements[0]!.completed).toBe(true);
    expect(refreshed.requirements[0]!.deadline_on).toBe("2026-12-31");
    expect(refreshed.requirements[0]!.notes).toBe("Verified via secure message");
  });

  it("routes education_funding and tax_payment search hits and localizes their labels", async () => {
    expect(SEARCH_TABLE_TO_SCREEN.education_funding).toBe("education");
    expect(SEARCH_TABLE_TO_SCREEN.tax_payment).toBe("tax");

    const hitsByQuery: Record<string, SearchHitDto[]> = {
      "qa-verify-fall-grant": [
        {
          table: "education_funding",
          record_id: 11,
          field: "academic_term",
          label: "qa-verify-fall-grant",
        },
      ],
      "qa-verify-tax-pay": [
        {
          table: "tax_payment",
          record_id: 22,
          field: "processor_name",
          label: "qa-verify-tax-pay",
        },
      ],
    };
    const transport: IpcTransport = {
      async invoke<T>(command: string, args?: Record<string, unknown>): Promise<T> {
        if (command === "search_book") {
          const query = typeof args?.query === "string" ? args.query : "";
          return (hitsByQuery[query] ?? []) as T;
        }
        throw new Error(`Unexpected IPC command: ${command}`);
      },
    };
    const client = createClient(transport);

    function LabelProbe() {
      const { t } = useI18n();
      return (
        <div>
          <span data-testid="lbl-edu-table">{localizeSearchTableName("education_funding", t)}</span>
          <span data-testid="lbl-tax-table">{localizeSearchTableName("tax_payment", t)}</span>
          <span data-testid="lbl-term">{localizeFieldName("academic_term", t)}</span>
          <span data-testid="lbl-source">{localizeFieldName("source_or_institution", t)}</span>
          <span data-testid="lbl-confirm">{localizeFieldName("confirmation_number", t)}</span>
          <span data-testid="lbl-processor">{localizeFieldName("processor_name", t)}</span>
          <span data-testid="lbl-site">{localizeFieldName("site_url", t)}</span>
        </div>
      );
    }

    function Harness() {
      const [active, setActive] = useState<ActiveScreen>("needs-review");
      return (
        <I18nProvider initialLocale="en">
          <LabelProbe />
          <p data-testid="active-screen">{active}</p>
          <SearchBar
            client={client}
            lockEpoch={0}
            onSelectHit={(hit) => {
              const target = SEARCH_TABLE_TO_SCREEN[hit.table];
              if (target) {
                setActive(target);
              }
            }}
            onLockedError={vi.fn()}
          />
        </I18nProvider>
      );
    }

    render(<Harness />);
    expect(screen.getByTestId("lbl-edu-table")).toHaveTextContent("Academic funding");
    expect(screen.getByTestId("lbl-tax-table")).toHaveTextContent("Tax payments");
    expect(screen.getByTestId("lbl-term")).toHaveTextContent("Academic term");
    expect(screen.getByTestId("lbl-source")).toHaveTextContent("Source / institution");
    expect(screen.getByTestId("lbl-confirm")).toHaveTextContent("Confirmation #");
    expect(screen.getByTestId("lbl-processor")).toHaveTextContent("Processor name");
    expect(screen.getByTestId("lbl-site")).toHaveTextContent("Payment portal URL");

    const input = screen.getByRole("combobox", { name: /Search book/i });
    fireEvent.change(input, { target: { value: "qa-verify-fall-grant" } });
    const eduResults = await screen.findByTestId("search-results");
    expect(within(eduResults).getByTestId("search-group-education_funding")).toHaveTextContent(
      "Academic funding",
    );
    expect(eduResults).toHaveTextContent("Academic term");
    fireEvent.click(within(eduResults).getAllByRole("option")[0]!);
    expect(screen.getByTestId("active-screen")).toHaveTextContent("education");

    fireEvent.change(input, { target: { value: "qa-verify-tax-pay" } });
    const taxResults = await screen.findByTestId("search-results");
    expect(within(taxResults).getByTestId("search-group-tax_payment")).toHaveTextContent(
      "Tax payments",
    );
    expect(taxResults).toHaveTextContent("Processor name");
    fireEvent.click(within(taxResults).getAllByRole("option")[0]!);
    expect(screen.getByTestId("active-screen")).toHaveTextContent("tax");
  });
});
