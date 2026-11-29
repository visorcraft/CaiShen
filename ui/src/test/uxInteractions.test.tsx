import { describe, expect, it } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "@/App";
import { createClient, type IpcTransport } from "@/ipc/client";
import type { SearchHitDto } from "@/ipc/types";
import { createMockBackend, makeQaRow } from "./mockTransport";

describe("UX Interactions, Keyboard Accessibility, and Shell Ergonomics", () => {
  it("supports WAI-ARIA APG TabBar roving tabIndex and Arrow/Home/End keyboard navigation on UnlockScreen and RegisterGrid", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({ unlocked: false });

    render(<App client={backend.client} />);

    const unlockTab = await screen.findByRole("tab", { name: "Unlock book" });
    const createTab = screen.getByRole("tab", { name: "Create new book" });
    const hostedTab = screen.getByRole("tab", { name: "Connect to host" });

    // Only active tab is in tab sequence (roving tabIndex).
    expect(unlockTab).toHaveAttribute("aria-selected", "true");
    expect(unlockTab).toHaveAttribute("tabindex", "0");
    expect(createTab).toHaveAttribute("tabindex", "-1");
    expect(hostedTab).toHaveAttribute("tabindex", "-1");

    // ArrowRight moves selection & focus to Create new book; End jumps to Connect to host; Home returns to Unlock book.
    unlockTab.focus();
    fireEvent.keyDown(unlockTab, { key: "ArrowRight" });
    expect(createTab).toHaveAttribute("aria-selected", "true");
    expect(document.activeElement).toBe(createTab);

    fireEvent.keyDown(createTab, { key: "End" });
    expect(hostedTab).toHaveAttribute("aria-selected", "true");
    expect(document.activeElement).toBe(hostedTab);

    fireEvent.keyDown(hostedTab, { key: "Home" });
    expect(unlockTab).toHaveAttribute("aria-selected", "true");
    expect(document.activeElement).toBe(unlockTab);

    // UnlockScreen passphrase Reveal/Hide toggle flips input type and auto-hides on tab switch!
    const passphraseInput = screen.getByLabelText("Passphrase") as HTMLInputElement;
    expect(passphraseInput.type).toBe("password");
    const revealBtn = screen.getByRole("button", { name: "Reveal" });
    await user.click(revealBtn);
    expect(passphraseInput.type).toBe("text");
    expect(screen.getByRole("button", { name: "Hide" })).toHaveAttribute("aria-pressed", "true");

    // Switching tab re-masks passphrase input automatically.
    await user.click(createTab);
    expect((screen.getByLabelText("Passphrase") as HTMLInputElement).type).toBe("password");
  });

  it("supports SearchBar ArrowDown/ArrowUp/Home/End/Enter/Escape keyboard navigation and outside-click dismissal", async () => {
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-26",
      accounts: [
        makeQaRow({ id: 1, name: "Alpha Checking", kind: "checking", bucket: "cash" }),
        makeQaRow({ id: 2, name: "Beta Savings", kind: "savings", bucket: "cash" }),
      ],
    });
    const hits: SearchHitDto[] = [
      { table: "account", record_id: 1, field: "name", label: "Alpha Checking" },
      { table: "property", record_id: 10, field: "nickname", label: "Lake Cabin" },
      { table: "vehicle", record_id: 20, field: "nickname", label: "Suburban SUV" },
    ];
    const transport: IpcTransport = {
      async invoke<T>(command: string, args?: Record<string, unknown>): Promise<T> {
        if (command === "search_book") {
          return hits as T;
        }
        return backend.transport.invoke<T>(command, args);
      },
    };

    render(<App client={createClient(transport)} />);
    await screen.findByRole("heading", { name: "Needs review" });

    const searchInput = screen.getByRole("combobox", { name: /Search book/i });
    fireEvent.focus(searchInput);
    fireEvent.change(searchInput, { target: { value: "search" } });
    const listbox = await screen.findByRole("listbox");
    const options = within(listbox).getAllByRole("option");
    expect(options).toHaveLength(3);

    // First option starts active; ArrowDown -> End -> Home -> ArrowDown -> Enter activates Lake Cabin.
    expect(searchInput.getAttribute("aria-activedescendant")).toBe(options[0]?.id);
    fireEvent.keyDown(searchInput, { key: "ArrowDown" });
    expect(searchInput.getAttribute("aria-activedescendant")).toBe(options[1]?.id);
    fireEvent.keyDown(searchInput, { key: "End" });
    expect(searchInput.getAttribute("aria-activedescendant")).toBe(options[2]?.id);
    fireEvent.keyDown(searchInput, { key: "Home" });
    expect(searchInput.getAttribute("aria-activedescendant")).toBe(options[0]?.id);
    fireEvent.keyDown(searchInput, { key: "ArrowDown" });
    expect(searchInput.getAttribute("aria-activedescendant")).toBe(options[1]?.id);
    fireEvent.keyDown(searchInput, { key: "Enter" });

    expect(await screen.findByRole("heading", { name: /Assets & property/i })).toBeInTheDocument();

    // Open search again: first Escape closes popover while keeping query; second Escape clears query.
    fireEvent.change(searchInput, { target: { value: "lake" } });
    await screen.findByRole("listbox");
    fireEvent.keyDown(searchInput, { key: "Escape" });
    await waitFor(() => {
      expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
    });
    expect(searchInput).toHaveValue("lake");
    fireEvent.keyDown(searchInput, { key: "Escape" });
    expect(searchInput).toHaveValue("");

    // Outside mousedown dismisses open search popover cleanly.
    fireEvent.change(searchInput, { target: { value: "lake" } });
    await screen.findByRole("listbox");
    fireEvent.mouseDown(document.body);
    await waitFor(() => {
      expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
    });
  });

  it("supports NetWorthScreen SVG chart keyboard inspection readout and modal backdrop-click dismissal", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-26",
      snapshots: [
        {
          id: 1,
          as_of: "2026-10-01",
          origin: "computed",
          revised: false,
          include_entities: true,
          unallocated_minor: "0",
          buckets: [{ bucket: "cash", total_minor: "100000" }],
          total_minor: "100000",
          gaps: [],
        },
        {
          id: 2,
          as_of: "2026-11-01",
          origin: "computed",
          revised: false,
          include_entities: true,
          unallocated_minor: "0",
          buckets: [{ bucket: "cash", total_minor: "250000" }],
          total_minor: "250000",
          gaps: [],
        },
      ],
    });

    render(<App client={backend.client} />);
    await screen.findByRole("heading", { name: "Needs review" });

    // Navigate to Net Worth and inspect SVG chart point via keyboard Enter.
    await user.click(screen.getByRole("button", { name: /^Net worth/i }));
    const dot = await screen.findByTestId("nw-chart-total-dot-2026-11-01");
    dot.focus();
    fireEvent.keyDown(dot, { key: "Enter" });
    const readout = await screen.findByTestId("nw-chart-readout");
    expect(readout).toHaveAttribute("role", "status");
    expect(readout).toHaveTextContent("$2,500.00");

    // Pressing Enter again toggles selection off.
    fireEvent.keyDown(dot, { key: "Enter" });
    expect(screen.queryByTestId("nw-chart-readout")).not.toBeInTheDocument();

    // Dedicated SettingsPage theme swatch keyboard navigation + Back to ledger restores exact Net worth screen.
    await user.click(screen.getByRole("button", { name: "Settings" }));
    const appearancePanel = await screen.findByTestId("settings-panel-appearance");
    const themeCards = Array.from(appearancePanel.querySelectorAll<HTMLButtonElement>(".theme-card"));
    expect(themeCards.length).toBeGreaterThanOrEqual(3);
    themeCards[0]!.focus();
    fireEvent.keyDown(themeCards[0]!, { key: "ArrowRight" });
    expect(document.activeElement).toBe(themeCards[1]);
    fireEvent.keyDown(themeCards[1]!, { key: "End" });
    expect(document.activeElement).toBe(themeCards[themeCards.length - 1]);
    fireEvent.keyDown(themeCards[themeCards.length - 1]!, { key: "Home" });
    expect(document.activeElement).toBe(themeCards[0]);

    await user.click(screen.getByTestId("settings-back-btn"));
    expect(await screen.findByRole("heading", { name: "Net worth" })).toBeInTheDocument();

    // Modal backdrop-click dismissal on AddPersonDialog.
    await user.click(screen.getByRole("button", { name: "Add person" }));
    const personDialog = await screen.findByRole("dialog", { name: "Add person" });
    fireEvent.click(personDialog);
    await waitFor(() => {
      expect(screen.queryByRole("dialog", { name: "Add person" })).not.toBeInTheDocument();
    });
  });

  it("supports Ctrl+K search focus, Ctrl+Shift+L instant lock, live document.title updates, and Follow-system languagechange reactivity", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-26",
      settings: { language: "system" },
    });

    const origLanguages = navigator.languages;
    const origLanguage = navigator.language;
    Object.defineProperty(navigator, "languages", { configurable: true, value: ["en-US"] });
    Object.defineProperty(navigator, "language", { configurable: true, value: "en-US" });

    try {
      render(<App client={backend.client} />);
      await screen.findByRole("heading", { name: "Needs review" });

      // Live document.title reflects active screen and localized app name (never file path!).
      expect(document.title).toBe("Needs review - CaiShen");
      expect(screen.getByRole("navigation", { name: "Navigation" })).toBeInTheDocument();

      await user.click(screen.getByRole("button", { name: /^Register/i }));
      await screen.findByTestId("register-grid");
      expect(document.title).toBe("Register - CaiShen");

      // OS language changes to Thai while "system" preference is active -> live updates UI & title!
      Object.defineProperty(navigator, "languages", { configurable: true, value: ["th-TH"] });
      Object.defineProperty(navigator, "language", { configurable: true, value: "th-TH" });
      fireEvent(window, new Event("languagechange"));

      await waitFor(() => {
        expect(document.documentElement.lang).toBe("th");
        expect(document.title).toBe("ทะเบียนบัญชี - ไฉ่ซิงเอี๊ย (CaiShen)");
      });

      // Ctrl+K focuses global SearchBar input.
      const searchInput = screen.getByRole("combobox", { name: /ค้นหาสมุดบัญชี/i });
      expect(document.activeElement).not.toBe(searchInput);
      fireEvent.keyDown(window, { key: "k", ctrlKey: true });
      expect(document.activeElement).toBe(searchInput);

      // Ctrl+Shift+L locks book immediately behind privacy curtain & updates title.
      fireEvent.keyDown(window, { key: "L", ctrlKey: true, shiftKey: true });
      expect(await screen.findByTestId("lock-privacy-curtain")).toBeInTheDocument();
      expect(document.title).toBe("ล็อกสมุดบัญชีแล้ว - ไฉ่ซิงเอี๊ย (CaiShen)");
    } finally {
      Object.defineProperty(navigator, "languages", { configurable: true, value: origLanguages });
      Object.defineProperty(navigator, "language", { configurable: true, value: origLanguage });
    }
  });

  it("supports ColumnLayoutPanel Escape-to-close with focus restoration, column-qualified aria-labels, and RegisterGrid filter Escape-to-clear", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-26",
      accounts: [
        makeQaRow({ id: 1, name: "Alpha Checking", kind: "checking", bucket: "cash" }),
        makeQaRow({ id: 2, name: "Beta Savings", kind: "savings", bucket: "cash" }),
      ],
    });

    render(<App client={backend.client} />);
    await user.click(await screen.findByRole("button", { name: /^Register/i }));
    await screen.findByTestId("balance-cell-1");

    const toolsBtn = screen.getByRole("button", { name: "Table tools" });
    await user.click(toolsBtn);
    await user.click(screen.getByRole("button", { name: "Columns" }));
    const layoutPanel = await screen.findByTestId("column-layout-panel");

    // Column-qualified accessible labels distinguish every column's controls.
    const balanceWidthInput = within(layoutPanel).getByRole("spinbutton", {
      name: "Balance Width (px)",
    });
    expect(
      within(layoutPanel).getByRole("button", { name: "Balance Move left" }),
    ).toBeInTheDocument();
    expect(
      within(layoutPanel).getByRole("button", { name: "Balance Move right" }),
    ).toBeInTheDocument();

    // Pressing Escape inside the panel closes it and restores focus to the Columns trigger.
    balanceWidthInput.focus();
    fireEvent.keyDown(balanceWidthInput, { key: "Escape" });
    await waitFor(() => {
      expect(screen.queryByTestId("column-layout-panel")).not.toBeInTheDocument();
    });
    expect(document.activeElement).toBe(toolsBtn);
    await user.click(toolsBtn);

    // Register filter input clears on first Escape; second Escape closes Table tools and restores focus.
    const filterSelect = screen.getByRole("combobox", { name: "Filter column" });
    fireEvent.change(filterSelect, { target: { value: "name" } });
    const filterValueInput = screen.getByRole("textbox", { name: "Filter value" });
    fireEvent.change(filterValueInput, { target: { value: "Alpha" } });
    expect(filterValueInput).toHaveValue("Alpha");
    fireEvent.keyDown(filterValueInput, { key: "Escape" });
    expect(filterValueInput).toHaveValue("");
    expect(toolsBtn).toHaveAttribute("aria-expanded", "true");
    fireEvent.keyDown(filterValueInput, { key: "Escape" });
    expect(toolsBtn).toHaveAttribute("aria-expanded", "false");
    expect(toolsBtn).toHaveFocus();
    await user.click(toolsBtn);
    expect(screen.getByRole("textbox", { name: "Filter value" })).toHaveValue("");
  });

  it("resets AddPersonDialog and AddAccountDialog draft fields on cancel/reopen and routes openLoginUrl locked errors to LockCurtain", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-26",
      accounts: [
        makeQaRow({
          id: 1,
          name: "Alpha Checking",
          kind: "checking",
          bucket: "cash",
          login_url: "https://bank.example.com/login",
        }),
      ],
    });
    const transport: IpcTransport = {
      async invoke<T>(command: string, args?: Record<string, unknown>): Promise<T> {
        if (command === "open_login_url") {
          throw { code: "locked" };
        }
        return backend.transport.invoke<T>(command, args);
      },
    };

    render(<App client={createClient(transport)} />);
    await screen.findByRole("heading", { name: "Needs review" });

    // AddPersonDialog clears unsaved drafts when cancelled and reopened.
    await user.click(screen.getByRole("button", { name: "Add person" }));
    const personDialog = await screen.findByRole("dialog", { name: "Add person" });
    fireEvent.change(within(personDialog).getByLabelText("Legal name"), {
      target: { value: "Unsaved Legal" },
    });
    fireEvent.change(within(personDialog).getByLabelText("Preferred name"), {
      target: { value: "Unsaved" },
    });
    await user.click(within(personDialog).getAllByRole("button", { name: "Cancel" })[0]!);
    await waitFor(() => {
      expect(screen.queryByRole("dialog", { name: "Add person" })).not.toBeInTheDocument();
    });

    await user.click(screen.getByRole("button", { name: "Add person" }));
    const reopenedPersonDialog = await screen.findByRole("dialog", { name: "Add person" });
    expect(within(reopenedPersonDialog).getByLabelText("Legal name")).toHaveValue("");
    expect(within(reopenedPersonDialog).getByLabelText("Preferred name")).toHaveValue("");
    await user.click(within(reopenedPersonDialog).getAllByRole("button", { name: "Cancel" })[0]!);

    // AddAccountDialog clears unsaved drafts when cancelled and reopened.
    await user.click(screen.getByRole("button", { name: "Add account" }));
    const accountDialog = await screen.findByRole("dialog", { name: "Add account or card" });
    fireEvent.change(within(accountDialog).getByLabelText("Account name"), {
      target: { value: "Unsaved Account" },
    });
    await user.click(within(accountDialog).getAllByRole("button", { name: "Cancel" })[0]!);
    await waitFor(() => {
      expect(screen.queryByRole("dialog", { name: "Add account or card" })).not.toBeInTheDocument();
    });

    await user.click(screen.getByRole("button", { name: "Add account" }));
    const reopenedAccountDialog = await screen.findByRole("dialog", { name: "Add account or card" });
    expect(within(reopenedAccountDialog).getByLabelText("Account name")).toHaveValue("");
    await user.click(within(reopenedAccountDialog).getAllByRole("button", { name: "Cancel" })[0]!);

    // Opening RowDetailDrawer and clicking Open login when open_login_url rejects with "locked" mounts LockCurtain immediately.
    await user.click(screen.getByRole("button", { name: /^Register/i }));
    await screen.findByTestId("balance-cell-1");
    await user.click(screen.getByRole("button", { name: "Alpha Checking" }));
    const openLoginBtn = await screen.findByRole("button", { name: "Open login" });
    await user.click(openLoginBtn);
    expect(await screen.findByTestId("lock-privacy-curtain")).toBeInTheDocument();
  });

  it("wires PasswordInput aria-controls/aria-pressed and keeps modal focus trapped on Ctrl+K while allowing Ctrl+Shift+L lock", async () => {
    const user = userEvent.setup();
    const lockedBackend = createMockBackend({ unlocked: false });

    const { unmount } = render(<App client={lockedBackend.client} />);
    const passphraseInput = (await screen.findByLabelText("Passphrase")) as HTMLInputElement;
    const revealBtn = screen.getByRole("button", { name: "Reveal" });
    expect(passphraseInput.id).toBeTruthy();
    expect(revealBtn).toHaveAttribute("aria-controls", passphraseInput.id);
    expect(revealBtn).toHaveAttribute("aria-pressed", "false");
    await user.click(revealBtn);
    expect(screen.getByRole("button", { name: "Hide" })).toHaveAttribute("aria-pressed", "true");
    unmount();

    const unlockedBackend = createMockBackend({ unlocked: true, today: "2026-11-26" });
    render(<App client={unlockedBackend.client} />);
    await screen.findByRole("heading", { name: "Needs review" });

    // Open AddPersonDialog modal -> Ctrl+K must NOT steal focus to background SearchBar.
    await user.click(screen.getByRole("button", { name: "Add person" }));
    const personDialog = await screen.findByRole("dialog", {
      name: "Add person",
    });
    const searchInput = screen.getByRole("combobox", { name: /Search book/i });
    fireEvent.keyDown(window, { key: "k", ctrlKey: true });
    expect(document.activeElement).not.toBe(searchInput);
    expect(personDialog.contains(document.activeElement)).toBe(true);

    // Emergency Ctrl+Shift+L lock STILL works immediately even with a modal open.
    fireEvent.keyDown(window, { key: "L", ctrlKey: true, shiftKey: true });
    expect(await screen.findByTestId("lock-privacy-curtain")).toBeInTheDocument();
  });
});
